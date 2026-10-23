import AVFoundation
import CryptoKit
import Foundation

final class JobCancellation: @unchecked Sendable {
    let handle: BandMixerCancellation
    private let downloadLock = NSLock()
    private var preserveDownload = false
    var keepsBackgroundDownload: Bool {
        downloadLock.lock(); defer { downloadLock.unlock() }; return preserveDownload
    }
    init() throws {
        guard let handle = BandMixerCreateCancellation() else { throw AppFailure("작업을 준비하지 못했습니다.") }
        self.handle = handle
    }
    func cancel(keepDownload: Bool = false) {
        downloadLock.lock(); preserveDownload = keepDownload; downloadLock.unlock()
        BandMixerCancel(handle)
    }
    func check() throws { if BandMixerIsCancelled(handle) || Task<Never, Never>.isCancelled { throw CancellationError() } }
    deinit { BandMixerDestroyCancellation(handle) }
}

enum AudioFiles {
    static func native(_ call: (UnsafeMutablePointer<CChar>, Int32) -> Bool) throws {
        var message = [CChar](repeating: 0, count: 2048)
        let capacity = Int32(message.count)
        guard call(&message, capacity) else { throw AppFailure(String(cString: message)) }
    }
    static func frames(_ url: URL) throws -> Int64 {
        let bytes = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard bytes > 0, bytes % 4 == 0 else { throw AppFailure("PCM 길이가 올바르지 않습니다.") }
        return Int64(bytes / 4)
    }
    static func verifyModel(_ bundle: Bundle = .main) throws -> URL {
        struct Contract: Decodable { let file: String; let bytes: Int; let sha256: String }
        guard let metadata = bundle.url(forResource: "model", withExtension: "json", subdirectory: "models") else { throw AppFailure("모델 정보가 없습니다.") }
        let contract = try JSONDecoder().decode(Contract.self, from: Data(contentsOf: metadata))
        let model = metadata.deletingLastPathComponent().appendingPathComponent(contract.file)
        guard try model.resourceValues(forKeys: [.fileSizeKey]).fileSize == contract.bytes else { throw AppFailure("모델 크기가 다릅니다.") }
        let file = try FileHandle(forReadingFrom: model); defer { try? file.close() }
        var hash = SHA256(); var bytes = 0
        while bytes < contract.bytes {
            let read = try autoreleasepool { () throws -> Int in
                let data = try file.read(upToCount: min(65536, contract.bytes - bytes)) ?? Data()
                hash.update(data: data); return data.count
            }
            if read == 0 { break }; bytes += read
        }
        guard bytes == contract.bytes, hash.finalize().map({ String(format: "%02x", $0) }).joined() == contract.sha256 else {
            throw AppFailure("모델 크기 또는 해시가 다릅니다.")
        }
        return model
    }
    static func decode(_ source: URL, to target: URL, token: JobCancellation, expectedFrames: Int64? = nil) throws -> Int64 {
        try token.check()
        if source.pathExtension.lowercased() == "flac", try isStandardFlac(source) {
            try native { BandMixerDecodeFlac(source.path, target.path, token.handle, $0, $1) }
            let count = try frames(target)
            guard expectedFrames == nil || expectedFrames == count else { throw AppFailure("파트 길이가 원래 음원과 다릅니다.") }
            return count
        }
        // AVAudioConverter owns sample-rate and channel conversion; no whole-song allocation.
        let file: AVAudioFile
        do { file = try AVAudioFile(forReading: source) }
        catch { throw AppFailure("오디오 열기 (\(source.lastPathComponent)): \(String(reflecting: error))") }
        guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 44100, channels: 2, interleaved: true),
              let converter = AVAudioConverter(from: file.processingFormat, to: format),
              let input = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 8192),
              let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192) else { throw AppFailure("지원하지 않는 오디오 형식입니다.") }
        guard FileManager.default.createFile(atPath: target.path, contents: nil) else { throw AppFailure("PCM 파일을 만들 수 없습니다.") }
        let writer = try FileHandle(forWritingTo: target); defer { try? writer.close() }
        let sourceFrames = file.length
        var ended = false
        while true {
            try token.check()
            let finished = try autoreleasepool { () throws -> Bool in
                var readError: Error?
                var conversionError: NSError?
                let status = converter.convert(to: output, error: &conversionError) { count, state in
                    if ended || file.framePosition >= sourceFrames { state.pointee = .endOfStream; return nil }
                    do {
                        try token.check()
                        let framesToRead = AVAudioFrameCount(min(Int64(min(count, input.frameCapacity)), sourceFrames - file.framePosition))
                        try file.read(into: input, frameCount: framesToRead)
                        if input.frameLength == 0 { ended = true; state.pointee = .endOfStream; return nil }
                        state.pointee = .haveData; return input
                    } catch { readError = AppFailure("오디오 읽기 (\(file.framePosition)/\(sourceFrames)): \(String(reflecting: error))"); state.pointee = .endOfStream; ended = true; return nil }
                }
                if let readError { throw readError }
                if let conversionError { throw conversionError }
                let buffer = output.audioBufferList.pointee.mBuffers
                if output.frameLength > 0, let data = buffer.mData { try writer.write(contentsOf: Data(bytes: data, count: Int(output.frameLength) * 4)) }
                if status == .endOfStream { return true }
                if status == .error { throw AppFailure("오디오 변환에 실패했습니다.") }
                return false
            }
            if finished { break }
        }
        try writer.synchronize()
        let count = try frames(target)
        guard expectedFrames == nil || expectedFrames == count else { throw AppFailure("파트 길이가 원래 음원과 다릅니다.") }
        return count
    }
    static func encodeAac(_ pcm: URL, to target: URL, token: JobCancellation,
                          progress: (Double) -> Void = { _ in }) throws {
        try token.check()
        let count = try frames(pcm)
        guard !FileManager.default.fileExists(atPath: target.path),
              let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 44100, channels: 2, interleaved: true),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192) else {
            throw AppFailure("AAC 저장을 준비할 수 없습니다.")
        }
        let reader = try FileHandle(forReadingFrom: pcm); defer { try? reader.close() }
        // ExtAudioFile (used by AVAudioFile) writes the codec's priming/remainder metadata.
        // Release the writer before validation so the container is fully finalized.
        var writer: AVAudioFile?
        do {
            writer = try AVAudioFile(forWriting: target, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100.0,
                AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 128000
            ], commonFormat: .pcmFormatInt16, interleaved: true)
            var written: Int64 = 0
            var lastReport = Date.distantPast
            while written < count {
                try token.check()
                let length = Int(min(8192, count - written))
                try autoreleasepool {
                    let data = try reader.read(upToCount: length * 4) ?? Data()
                    guard data.count == length * 4, let destination = buffer.audioBufferList.pointee.mBuffers.mData else {
                        throw AppFailure("AAC 저장 중 PCM을 읽지 못했습니다.")
                    }
                    buffer.frameLength = AVAudioFrameCount(length)
                    data.copyBytes(to: destination.assumingMemoryBound(to: UInt8.self), count: data.count)
                    try writer!.write(from: buffer)
                }
                written += Int64(length)
                let now = Date()
                if written == count || now.timeIntervalSince(lastReport) >= 0.5 {
                    progress(Double(written) / Double(count)); lastReport = now
                }
            }
            writer = nil
            try token.check()
            try validateAac(target, frames: count)
        } catch {
            writer = nil
            try? FileManager.default.removeItem(at: target)
            throw error
        }
    }
    static func validateAac(_ url: URL, frames: Int64) throws {
        let file = try AVAudioFile(forReading: url)
        guard frames > 0, file.length == frames,
              file.fileFormat.streamDescription.pointee.mFormatID == kAudioFormatMPEG4AAC,
              file.fileFormat.sampleRate == 44100, file.fileFormat.channelCount == 2 else {
            throw AppFailure("AAC 파트 길이 또는 형식이 다릅니다.")
        }
    }
    private static func isStandardFlac(_ url: URL) throws -> Bool {
        let file = try FileHandle(forReadingFrom: url); defer { try? file.close() }
        let data = try file.read(upToCount: 42) ?? Data()
        guard data.count == 42, Array(data.prefix(4)) == [102, 76, 97, 67], data[4] & 0x7f == 0 else { return false }
        var packed: UInt64 = 0
        for byte in data[18..<26] { packed = (packed << 8) | UInt64(byte) }
        return packed >> 44 == 44100 && ((packed >> 41) & 7) + 1 == 2 && ((packed >> 36) & 31) + 1 == 16
    }
    static func validateFlac(_ url: URL, frames: Int64) throws {
        let file = try FileHandle(forReadingFrom: url); defer { try? file.close() }
        let data = try file.read(upToCount: 42) ?? Data()
        guard data.count == 42, Array(data.prefix(4)) == [102, 76, 97, 67], data[4] & 0x7f == 0,
              data[5] == 0, data[6] == 0, data[7] == 34 else { throw AppFailure("FLAC 헤더가 올바르지 않습니다.") }
        var packed: UInt64 = 0
        for byte in data[18..<26] { packed = (packed << 8) | UInt64(byte) }
        guard packed >> 44 == 44100, ((packed >> 41) & 7) + 1 == 2, ((packed >> 36) & 31) + 1 == 16,
              Int64(packed & 0xfffffffff) == frames else { throw AppFailure("FLAC 파트 길이 또는 형식이 다릅니다.") }
    }
}
