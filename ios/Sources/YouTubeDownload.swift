import Foundation
import YouTubeKit

enum YouTubeDownload {
    static func videoID(_ text: String) throws -> String {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""), let host = url.host?.lowercased() else { throw AppFailure("유튜브 URL을 확인해 주세요.") }
        let parts = url.pathComponents.filter { $0 != "/" }
        let id: String?
        if host == "youtu.be" { id = parts.first }
        else if ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].contains(host) {
            if parts.first == "watch" { id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "v" })?.value }
            else if ["shorts", "embed", "live"].contains(parts.first ?? ""), parts.count == 2 { id = parts[1] }
            else { id = nil }
        } else { id = nil }
        guard let id, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { throw AppFailure("지원하는 유튜브 URL이 아닙니다.") }
        return id
    }
    static func download(_ text: String, directory: URL, token: JobCancellation, cache: YouTubeSourceCache? = nil,
                         progress: @escaping @Sendable (String, String, Double?) -> Void) async throws -> (URL, String) {
        let id = try videoID(text)
        try token.check()
        if let restored = try cache?.restore(id, to: directory) {
            try token.check()
            progress("importing", "이전에 다운로드한 음원으로 다시 분리합니다.", 0.05)
            return restored
        }
        var lastError: Error = AppFailure("유튜브 다운로드에 실패했습니다.")
        for attempt in 1...3 {
            try token.check()
            var audioDownloaded = false
            do {
                progress("youtube", "유튜브 음원 확인 중", nil)
                // Explicit local-only: no remote fallback, proxy, or third-party extraction server.
                let video = YouTube(videoID: id, methods: [.local])
                let streams = try await video.streams
                guard let stream = streams.filterAudioOnly().filter({ $0.fileExtension == .m4a }).highestAudioBitrateStream() else {
                    throw AppFailure("iOS에서 읽을 수 있는 M4A 오디오 스트림이 없습니다.")
                }
                try token.check()
                let metadata = try? await video.metadata
                let destination = directory.appendingPathComponent("youtube.m4a")
                progress("downloading", "유튜브 음원을 다운로드합니다.", 0)
                let transfer = ResumableAudioTransfer(url: stream.url, destination: destination, token: token, progress: progress)
                try await withTaskCancellationHandler { try await transfer.start() } onCancel: { transfer.cancel() }
                audioDownloaded = true
                let title = metadata?.title.isEmpty == false ? metadata!.title : "YouTube \(id)"
                // Commit the completed audio before optional artwork or separation can be interrupted.
                try cache?.store(id, title: title, audio: destination, staging: directory)
                try token.check()
                if let thumbnail = metadata?.thumbnail {
                    progress("downloading", "유튜브 커버 이미지를 준비합니다.", 0.05)
                    try await CoverArtwork.download(thumbnail.url, directory: directory, token: token)
                }
                try cache?.store(id, title: title, audio: destination, staging: directory)
                try token.check()
                return (destination, title)
            } catch {
                try token.check(); lastError = error
                if audioDownloaded { throw error }
                if let failure = error as? HTTPDownloadFailure, [401, 403, 404, 429].contains(failure.status) { throw error }
                if attempt < 3 { try await Task.sleep(for: .seconds(attempt)) }
            }
        }
        throw AppFailure("유튜브 로컬 추출·다운로드 실패: \(lastError.localizedDescription)")
    }
}

struct HTTPDownloadFailure: LocalizedError {
    let status: Int
    var errorDescription: String? { "음원 전송 HTTP \(status). 접근 제한 또는 요청 제한을 확인해 주세요." }
}

// URLSession's serial delegate queue streams directly to disk; response validators gate resumption.
private final class ResumableAudioTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    struct Resume: Codable { let validator: String; let total: Int64; let url: String }
    let url: URL, destination: URL, token: JobCancellation
    let progress: @Sendable (String, String, Double?) -> Void
    private let lock = NSLock()
    private var session: URLSession?
    private var cancelled = false
    private var continuation: CheckedContinuation<Void, Error>?
    private var writer: FileHandle?
    private var resume: Resume?
    private var received: Int64 = 0
    private var expected: Int64 = -1
    private var failure: Error?
    private var lastReported: TimeInterval = 0
    private var sidecar: URL { destination.appendingPathExtension("resume.json") }

    init(url: URL, destination: URL, token: JobCancellation, progress: @escaping @Sendable (String, String, Double?) -> Void) {
        self.url = url; self.destination = destination; self.token = token; self.progress = progress
    }
    func start() async throws {
        try token.check()
        guard url.scheme?.lowercased() == "https" else { throw AppFailure("HTTPS 음원 주소만 지원합니다.") }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            lock.lock(); defer { lock.unlock() }
            guard !cancelled else { continuation.resume(throwing: CancellationError()); return }
            self.continuation = continuation
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 45; configuration.timeoutIntervalForResource = 1800
            let queue = OperationQueue(); queue.maxConcurrentOperationCount = 1
            let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
            self.session = session
            var request = URLRequest(url: url)
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            if let data = try? Data(contentsOf: sidecar), let record = try? JSONDecoder().decode(Resume.self, from: data),
               record.url == url.absoluteString, record.total > 0,
               let bytes = try? destination.resourceValues(forKeys: [.fileSizeKey]).fileSize, bytes > 0, Int64(bytes) < record.total {
                resume = record; received = Int64(bytes)
                request.setValue("bytes=\(bytes)-", forHTTPHeaderField: "Range")
                request.setValue(record.validator, forHTTPHeaderField: "If-Range")
            }
            session.dataTask(with: request).resume()
        }
    }
    func cancel() { lock.lock(); cancelled = true; let active = session; lock.unlock(); active?.invalidateAndCancel() }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard request.url?.scheme?.lowercased() == "https" else { failure = AppFailure("안전하지 않은 다운로드 이동 주소입니다."); completionHandler(nil); return }
        completionHandler(request)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        do {
            try token.check()
            guard let http = response as? HTTPURLResponse else { throw AppFailure("음원 전송 응답이 올바르지 않습니다.") }
            guard [200, 206].contains(http.statusCode) else { throw HTTPDownloadFailure(status: http.statusCode) }
            let etag = http.value(forHTTPHeaderField: "ETag")
            let validator = (etag?.hasPrefix("W/") == false ? etag : nil) ?? http.value(forHTTPHeaderField: "Last-Modified")
            if http.statusCode == 206 {
                guard let resume, let value = http.value(forHTTPHeaderField: "Content-Range"),
                      let match = value.range(of: "^bytes [0-9]+-[0-9]+/[0-9]+$", options: .regularExpression), match == (value.startIndex..<value.endIndex) else { throw AppFailure("이어받기 응답이 올바르지 않습니다.") }
                let numbers = value.dropFirst(6).split(whereSeparator: { $0 == "-" || $0 == "/" }).compactMap { Int64($0) }
                guard numbers.count == 3, numbers[0] == received, numbers[1] == numbers[2] - 1,
                      numbers[2] == resume.total, validator == resume.validator,
                      http.expectedContentLength == numbers[1] - numbers[0] + 1 else { throw AppFailure("이어받기 범위 또는 파일 정보가 달라졌습니다.") }
                expected = resume.total
            } else {
                received = 0; expected = http.expectedContentLength
                if !FileManager.default.fileExists(atPath: destination.path) { FileManager.default.createFile(atPath: destination.path, contents: nil) }
                let file = try FileHandle(forWritingTo: destination); try file.truncate(atOffset: 0); try file.close()
            }
            if let validator, expected > 0 {
                try JSONEncoder().encode(Resume(validator: validator, total: expected, url: url.absoluteString)).write(to: sidecar, options: .atomic)
            } else { try? FileManager.default.removeItem(at: sidecar) }
            writer = try FileHandle(forWritingTo: destination); try writer?.seekToEnd()
            completionHandler(.allow)
        } catch {
            failure = error
            try? FileManager.default.removeItem(at: sidecar)
            completionHandler(.cancel)
        }
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        do {
            try token.check(); guard let writer else { throw AppFailure("다운로드 파일이 준비되지 않았습니다.") }
            try writer.write(contentsOf: data); received += Int64(data.count)
            if expected > 0 && received > expected { throw AppFailure("다운로드 길이가 예상보다 큽니다.") }
            let now = Date.timeIntervalSinceReferenceDate
            if now - lastReported > 0.2 {
                lastReported = now
                progress("downloading", "유튜브 음원 다운로드 중", expected > 0 ? 0.05 * Double(received) / Double(expected) : nil)
            }
        } catch { failure = error; dataTask.cancel() }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        do { try writer?.synchronize(); try writer?.close() } catch { failure = error }
        writer = nil
        var result = failure ?? error
        if result == nil && (received == 0 || (expected > 0 && received != expected)) { result = AppFailure("다운로드 파일 길이가 다릅니다.") }
        lock.lock(); let continuation = self.continuation; self.continuation = nil; self.session = nil; lock.unlock()
        if let result { continuation?.resume(throwing: result) }
        else { try? FileManager.default.removeItem(at: sidecar); continuation?.resume() }
        session.finishTasksAndInvalidate()
    }
}
