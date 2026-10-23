import AVFoundation
import Foundation
import UIKit

private final class PlaybackBuffer: @unchecked Sendable {
    let handle = BandMixerCreatePlayback()!
    deinit { BandMixerDestroyPlayback(handle) }
}

// One disk producer, one audio consumer. The render callback never reads a file or takes a lock.
private final class StemFeeder: @unchecked Sendable {
    let queue = DispatchQueue(label: "app.bandmixer.mk2.playback", qos: .userInitiated)
    let buffer: PlaybackBuffer
    let total: Int64
    private var readers: [FileHandle]
    private var next: Int64
    private var range: Range<Int64>?
    private var looping: Bool
    private var timer: DispatchSourceTimer?
    private var failure: String?
    private var ended = false

    init(files: [URL], buffer: PlaybackBuffer, total: Int64, start: Int64, range: Range<Int64>?, looping: Bool) throws {
        let position = range.map { $0.contains(start) ? start : $0.lowerBound } ?? start
        self.buffer = buffer; self.total = total; next = position; self.range = range; self.looping = looping
        readers = []
        do { for file in files { readers.append(try FileHandle(forReadingFrom: file)) } }
        catch { readers.forEach { try? $0.close() }; throw error }
        BandMixerResetPlayback(buffer.handle, position)
        queue.sync { fill() }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: .milliseconds(10))
        timer.setEventHandler { [weak self] in self?.fill() }
        self.timer = timer; timer.resume()
    }
    private func fill() {
        guard failure == nil, !ended else { return }
        do {
            while BandMixerPlaybackBuffered(buffer.handle) < 8192 {
                let end = range?.upperBound ?? total
                if next >= end {
                    if let range { next = range.lowerBound }
                    else if looping { next = 0 }
                    else { ended = true; return }
                }
                let count = Int(min(2048, (range?.upperBound ?? total) - next))
                guard count > 0 else { throw AppFailure("재생 구간이 올바르지 않습니다.") }
                var mixed = [Float](repeating: 0, count: count * 8)
                for stem in 0..<4 {
                    try readers[stem].seek(toOffset: UInt64(next * 4))
                    let pcm = try readers[stem].read(upToCount: count * 4) ?? Data()
                    guard pcm.count == count * 4 else { throw AppFailure("파트 파일 길이가 다릅니다.") }
                    pcm.withUnsafeBytes { bytes in
                        for frame in 0..<count { for ch in 0..<2 {
                            let sample = bytes.loadUnaligned(fromByteOffset: frame * 4 + ch * 2, as: Int16.self)
                            mixed[frame * 8 + stem * 2 + ch] = Float(Int16(littleEndian: sample)) / 32768
                        } }
                    }
                }
                guard BandMixerWritePlayback(buffer.handle, &mixed, Int32(count), next) else { return }
                next += Int64(count)
            }
        } catch { failure = error.localizedDescription }
    }
    func state() -> (Bool, String?) { queue.sync { ((ended && BandMixerPlaybackBuffered(buffer.handle) == 0) || BandMixerPlaybackAtEnd(buffer.handle), failure) } }
    func setLooping(_ enabled: Bool) {
        queue.sync { looping = enabled; if enabled { ended = false }; fill() }
    }
    func stop() {
        queue.sync { timer?.cancel(); timer = nil; readers.forEach { try? $0.close() }; readers = [] }
    }
}

@MainActor
final class StemPlayer {
    private let engine = AVAudioEngine()
    private let timePitch = AVAudioUnitTimePitch()
    private let buffer = PlaybackBuffer()
    private var source: AVAudioSourceNode!
    private var feeder: StemFeeder?
    private var pcmFiles: [URL] = []
    private var cache: URL?
    private var preparation: JobCancellation?
    private var preparationTasks: [UUID: Task<([URL], Int64), Error>] = [:]
    private var generation = UUID()
    private var total: Int64 = 0
    private var range: Range<Int64>?
    private var endObserved: Date?
    private(set) var state = PlaybackState()

    init() {
        let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!
        let buffer = self.buffer
        source = AVAudioSourceNode(format: format) { _, _, count, audio in
            let buffers = UnsafeMutableAudioBufferListPointer(audio)
            guard buffers.count == 2, let left = buffers[0].mData, let right = buffers[1].mData else { return kAudio_ParamError }
            BandMixerRenderPlayback(buffer.handle, Int32(count), left.assumingMemoryBound(to: Float.self), right.assumingMemoryBound(to: Float.self))
            return noErr
        }
        engine.attach(source); engine.attach(timePitch)
        engine.connect(source, to: timePitch, format: format)
        engine.connect(timePitch, to: engine.mainMixerNode, format: format)
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
            Task { @MainActor in self?.pause() }
        }
        NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  let reason = AVAudioSession.RouteChangeReason(rawValue: raw),
                  reason == .oldDeviceUnavailable || reason == .newDeviceAvailable || reason == .noSuitableRouteForCategory else { return }
            Task { @MainActor in self?.pause() }
        }
    }
    func stop() {
        generation = UUID(); preparation?.cancel(); preparation = nil
        for pending in preparationTasks.values { pending.cancel() }
        engine.stop(); feeder?.stop(); feeder = nil
        timePitch.auAudioUnit.reset()
        pcmFiles = []; total = 0; range = nil; endObserved = nil
        BandMixerResetPlayback(buffer.handle, 0)
        if let cache { try? FileManager.default.removeItem(at: cache) }; cache = nil
        state = PlaybackState()
    }
    func prepareForSeparation() async {
        let pending = Array(preparationTasks.values)
        stop()
        for task in pending { _ = try? await task.value }
    }
    func load(_ files: [URL], settings: TrackSettings, master: Float, sourceFrames: Int64? = nil) async {
        stop()
        let version = generation
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("playback-\(UUID().uuidString)")
        do {
            let token = try JobCancellation(); preparation = token
            let pending = Task.detached(priority: .userInitiated) { () throws -> ([URL], Int64) in
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                do {
                    guard files.count == 4 else { throw AppFailure("네 파트가 필요합니다.") }
                    var outputs: [URL] = []; var length: Int64?
                    for (i, file) in files.enumerated() {
                        try token.check()
                        let output = directory.appendingPathComponent("\(i).pcm")
                        let frames = try autoreleasepool { try AudioFiles.decode(file, to: output, token: token, expectedFrames: sourceFrames) }
                        guard length == nil || length == frames else { throw AppFailure("파트별 길이가 다릅니다.") }
                        length = frames; outputs.append(output)
                    }
                    try token.check(); return (outputs, length!)
                } catch { try? FileManager.default.removeItem(at: directory); throw error }
            }
            preparationTasks[version] = pending
            defer { preparationTasks.removeValue(forKey: version) }
            let result = try await pending.value
            guard version == generation else { try? FileManager.default.removeItem(at: directory); return }
            pcmFiles = result.0; total = result.1; cache = directory; preparation = nil
            state.duration = Double(total) / 44100; state.ready = true
            try rebuild(at: 0); apply(settings, master: master)
        } catch {
            if version == generation { state.error = error.localizedDescription; state.ready = false; preparation = nil }
        }
    }
    private func rebuild(at frame: Int64) throws {
        let playing = state.playing
        engine.stop(); feeder?.stop(); feeder = nil; timePitch.auAudioUnit.reset()
        BandMixerPlaybackLooping(buffer.handle, range != nil || state.looping)
        feeder = try StemFeeder(files: pcmFiles, buffer: buffer, total: total,
            start: max(0, min(total, frame)), range: range, looping: state.looping)
        endObserved = nil
        if playing { try activate(); try engine.start() }
    }
    private func activate() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default)
        try session.setActive(true)
    }
    func play() throws {
        guard state.ready else { return }
        if BandMixerPlaybackPosition(buffer.handle) >= total { try seek(0) }
        try activate(); try engine.start(); state.playing = true
    }
    func pause() { engine.pause(); state.playing = false }
    func seek(_ seconds: Double) throws {
        guard state.ready, seconds.isFinite else { return }
        try rebuild(at: Int64(min(state.duration, max(0, seconds)) * 44100))
    }
    func setRange(start: Double, end: Double, enabled: Bool) throws {
        guard start.isFinite, end.isFinite else { throw AppFailure("반복 구간이 올바르지 않습니다.") }
        let a = Int64(max(0, min(state.duration, start)) * 44100), b = Int64(max(0, min(state.duration, end)) * 44100)
        range = enabled && b > a ? a..<b : nil
        if state.ready { try rebuild(at: BandMixerPlaybackPosition(buffer.handle)) }
    }
    func gain(index: Int, value: Float, muted: Bool) { BandMixerPlaybackGain(buffer.handle, Int32(index), muted ? 0 : value) }
    func master(_ value: Float) { BandMixerPlaybackMaster(buffer.handle, value) }
    func apply(_ settings: TrackSettings, master: Float) {
        for i in 0..<4 { gain(index: i, value: settings.gains[i], muted: settings.muted[i]) }
        self.master(master)
        if timePitch.rate != settings.speed { timePitch.rate = settings.speed }
        state.speed = settings.speed
        if state.looping != settings.looping {
            state.looping = settings.looping
            BandMixerPlaybackLooping(buffer.handle, range != nil || settings.looping)
            feeder?.setLooping(settings.looping)
        }
    }
    func snapshot() -> PlaybackState {
        // The source renders ahead of the sound leaving TimePitch and the output device.
        // Query actual rendered sample history so latency compensation also respects A/B wraps.
        let latency = max(source.outputPresentationLatency, timePitch.auAudioUnit.latency)
        let delay = Int64(max(0, latency) * 44100 * Double(state.speed))
        state.position = min(state.duration, Double(BandMixerPlaybackPresentedPosition(buffer.handle, delay)) / 44100)
        if let (ended, failure) = feeder?.state() {
            if let failure { state.error = failure; state.ready = false; pause() }
            if ended && state.playing {
                if endObserved == nil { endObserved = Date() }
                if Date().timeIntervalSince(endObserved!) > max(0.2, timePitch.auAudioUnit.latency) { pause() }
            } else { endObserved = nil }
        }
        return state
    }
}
