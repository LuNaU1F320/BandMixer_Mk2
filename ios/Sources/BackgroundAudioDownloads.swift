import Foundation

/// iOS owns the HTTP transfer; the continued-processing task owns extraction/inference.
final class BackgroundAudioDownloads: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private struct Request: Codable { var id: String; var title: String }
    private struct Waiter {
        var requestID = UUID()
        var continuation: CheckedContinuation<Void, Error>
        var progress: @Sendable (String, String, Double?) -> Void
        var taskIdentifier: Int?
        var lastReported: TimeInterval = 0
    }
    let identifier: String
    private let cache: YouTubeSourceCache
    private let lock = NSLock()
    private var waiters: [String: Waiter] = [:]
    private var failures: [Int: Error] = [:]
    private var resumedTasks = Set<Int>()
    private var eventCompletion: (() -> Void)?
    private var session: URLSession!

    init(cache: YouTubeSourceCache, identifier: String) {
        self.cache = cache; self.identifier = identifier
        super.init()
        let configuration = URLSessionConfiguration.background(withIdentifier: identifier)
        configuration.isDiscretionary = false
        configuration.sessionSendsLaunchEvents = true
        configuration.timeoutIntervalForRequest = 60
        configuration.timeoutIntervalForResource = 1800
        let queue = OperationQueue(); queue.maxConcurrentOperationCount = 1
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    }
    func handleEvents(identifier: String, completion: @escaping () -> Void) {
        guard identifier == self.identifier else { completion(); return }
        lock.lock(); eventCompletion = completion; lock.unlock()
    }
    func finish() { session.finishTasksAndInvalidate() }
    func pending(_ id: String) async -> (URL, String)? {
        await withCheckedContinuation { continuation in
            session.getAllTasks { [self] tasks in
                guard let task = tasks.first(where: { $0.taskDescription == id && $0.state != .completed && $0.state != .canceling }),
                      let url = task.originalRequest?.url ?? task.currentRequest?.url,
                      let directory = try? cache.transferDirectory(id),
                      let data = try? Data(contentsOf: directory.appendingPathComponent("transfer.json")),
                      let request = try? JSONDecoder().decode(Request.self, from: data), request.id == id else {
                    continuation.resume(returning: nil); return
                }
                continuation.resume(returning: (url, request.title))
            }
        }
    }
    func download(id: String, url: URL, title: String, token: JobCancellation,
                  progress: @escaping @Sendable (String, String, Double?) -> Void) async throws {
        try token.check()
        guard url.scheme?.lowercased() == "https" else { throw AppFailure("안전한 다운로드 주소가 아닙니다.") }
        let directory = try cache.transferDirectory(id)
        try JSONEncoder().encode(Request(id: id, title: title)).write(to: directory.appendingPathComponent("transfer.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                lock.lock()
                guard waiters[id] == nil else { lock.unlock(); continuation.resume(throwing: AppFailure("이미 다운로드 중입니다.")); return }
                guard !BandMixerIsCancelled(token.handle) else { lock.unlock(); continuation.resume(throwing: CancellationError()); return }
                let waiter = Waiter(continuation: continuation, progress: progress)
                waiters[id] = waiter; lock.unlock()
                session.getAllTasks { [self] tasks in
                    lock.lock(); defer { lock.unlock() }
                    guard waiters[id]?.requestID == waiter.requestID else { return }
                    if cache.contains(id) {
                        waiters.removeValue(forKey: id)?.continuation.resume(); return
                    }
                    // Attach to a transfer that survived task expiration instead of downloading twice.
                    if let existing = tasks.first(where: { $0.taskDescription == id && $0.state != .completed && $0.state != .canceling }) {
                        waiters[id]?.taskIdentifier = existing.taskIdentifier
                        existing.resume(); return
                    }
                    for task in tasks where task.taskDescription != id { task.cancel() }
                    let task: URLSessionDownloadTask
                    if let data = try? Data(contentsOf: directory.appendingPathComponent("resume.data")) {
                        task = session.downloadTask(withResumeData: data)
                        resumedTasks.insert(task.taskIdentifier)
                    } else {
                        var request = URLRequest(url: url)
                        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
                        task = session.downloadTask(with: request)
                    }
                    waiters[id]?.taskIdentifier = task.taskIdentifier
                    task.taskDescription = id; task.resume()
                }
            }
        } onCancel: { [self] in cancel(id: id, keepDownload: token.keepsBackgroundDownload) }
    }
    func cancel(id: String, keepDownload: Bool) {
        lock.lock(); let waiter = waiters.removeValue(forKey: id); lock.unlock()
        if !keepDownload {
            session.getAllTasks { tasks in
                for task in tasks where task.taskDescription == id && task.taskIdentifier == waiter?.taskIdentifier { task.cancel() }
            }
        }
        waiter?.continuation.resume(throwing: CancellationError())
    }
    func discard(_ id: String) {
        lock.lock(); let generation = waiters[id]?.requestID; lock.unlock()
        session.getAllTasks { [self] tasks in
            lock.lock(); defer { lock.unlock() }
            guard waiters[id]?.requestID == generation else { return }
            for task in tasks where task.taskDescription == id { task.cancel() }
        }
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let id = downloadTask.taskDescription else { return }
        lock.lock()
        guard waiters[id]?.taskIdentifier == downloadTask.taskIdentifier else { lock.unlock(); return }
        let now = Date.timeIntervalSinceReferenceDate
        guard now - (waiters[id]?.lastReported ?? 0) >= 0.25 else { lock.unlock(); return }
        waiters[id]?.lastReported = now
        let report = waiters[id]?.progress; lock.unlock()
        report?("downloading", "유튜브 음원 다운로드 중", totalBytesExpectedToWrite > 0 ? 0.05 * min(1, Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)) : nil)
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // The temporary URL is valid only during this callback; commit before returning.
        do {
            guard let id = downloadTask.taskDescription, let response = downloadTask.response as? HTTPURLResponse else { throw AppFailure("다운로드 응답을 확인하지 못했습니다.") }
            guard [200, 206].contains(response.statusCode) else { throw HTTPDownloadFailure(status: response.statusCode) }
            guard response.url?.scheme?.lowercased() == "https", response.mimeType?.hasPrefix("text/") != true else { throw AppFailure("음원 파일을 받지 못했습니다.") }
            let directory = try cache.transferDirectory(id)
            let request = try JSONDecoder().decode(Request.self, from: Data(contentsOf: directory.appendingPathComponent("transfer.json")))
            guard request.id == id else { throw AppFailure("다운로드 기록이 일치하지 않습니다.") }
            try cache.store(id, title: request.title, audio: location)
            try? FileManager.default.removeItem(at: directory.appendingPathComponent("resume.data"))
        } catch {
            lock.lock(); failures[downloadTask.taskIdentifier] = error; lock.unlock()
        }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = task.taskDescription else { return }
        lock.lock()
        var result = failures.removeValue(forKey: task.taskIdentifier) ?? error
        if resumedTasks.remove(task.taskIdentifier) != nil, let http = result as? HTTPDownloadFailure,
           [401, 403].contains(http.status) { result = ResumedAudioDownloadFailure(underlying: http) }
        let waiter = waiters[id]?.taskIdentifier == task.taskIdentifier ? waiters.removeValue(forKey: id) : nil
        lock.unlock()
        if let directory = try? cache.transferDirectory(id) {
            let resume = directory.appendingPathComponent("resume.data")
            if let data = (error as NSError?)?.userInfo[NSURLSessionDownloadTaskResumeData] as? Data {
                try? data.write(to: resume, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } else { try? FileManager.default.removeItem(at: resume) }
        }
        if let result { waiter?.continuation.resume(throwing: result) }
        else { waiter?.continuation.resume() }
    }
    func urlSession(_ session: URLSession, taskIsWaitingForConnectivity task: URLSessionTask) {
        guard let id = task.taskDescription else { return }
        lock.lock(); let report = waiters[id]?.taskIdentifier == task.taskIdentifier ? waiters[id]?.progress : nil; lock.unlock()
        report?("waiting-network", "인터넷 연결을 기다리는 중", nil)
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async { [self] in
            lock.lock(); let completion = eventCompletion; eventCompletion = nil; lock.unlock()
            completion?()
        }
    }
}

struct ResumedAudioDownloadFailure: LocalizedError {
    let underlying: Error
    var errorDescription: String? { underlying.localizedDescription }
}
