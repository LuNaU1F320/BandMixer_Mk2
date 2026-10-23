import Foundation

/// iOS owns the HTTP transfer; the continued-processing task owns extraction/inference.
final class BackgroundAudioDownloads: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private struct Request: Codable { var id: String; var title: String; var taskIdentifier: Int? }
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
    private var knownTasks: [Int: String] = [:]
    private var discardedTasks = Set<Int>()
    private var discardCounts: [String: Int] = [:]
    private var discardCompletions: [Int: [CheckedContinuation<Void, Never>]] = [:]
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
                lock.lock(); defer { lock.unlock() }
                guard discardCounts[id] == nil else { continuation.resume(returning: nil); return }
                guard let task = tasks.first(where: { $0.taskDescription == id && $0.state != .completed && $0.state != .canceling }),
                      let url = task.originalRequest?.url ?? task.currentRequest?.url,
                      !discardedTasks.contains(task.taskIdentifier),
                      let directory = try? cache.existingTransferDirectory(id),
                      let data = try? Data(contentsOf: directory.appendingPathComponent("transfer.json")),
                      let request = try? JSONDecoder().decode(Request.self, from: data), request.id == id,
                      request.taskIdentifier == nil || request.taskIdentifier == task.taskIdentifier else {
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
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                lock.lock()
                guard waiters[id] == nil else { lock.unlock(); continuation.resume(throwing: AppFailure("이미 다운로드 중입니다.")); return }
                guard !BandMixerIsCancelled(token.handle) else { lock.unlock(); continuation.resume(throwing: CancellationError()); return }
                guard discardCounts[id] == nil else { lock.unlock(); continuation.resume(throwing: AppFailure("이전 다운로드를 정리하고 있습니다.")); return }
                let directory: URL
                do { directory = try cache.transferDirectory(id) }
                catch { lock.unlock(); continuation.resume(throwing: error); return }
                let waiter = Waiter(continuation: continuation, progress: progress)
                waiters[id] = waiter; lock.unlock()
                session.getAllTasks { [self] tasks in
                    lock.lock(); defer { lock.unlock() }
                    guard waiters[id]?.requestID == waiter.requestID else { return }
                    if cache.contains(id) {
                        waiters.removeValue(forKey: id)?.continuation.resume(); return
                    }
                    func attach(_ task: URLSessionTask) -> Bool {
                        do {
                            try JSONEncoder().encode(Request(id: id, title: title, taskIdentifier: task.taskIdentifier))
                                .write(to: directory.appendingPathComponent("transfer.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                            knownTasks[task.taskIdentifier] = id
                            waiters[id]?.taskIdentifier = task.taskIdentifier
                            return true
                        } catch {
                            discardedTasks.insert(task.taskIdentifier); task.cancel()
                            waiters.removeValue(forKey: id)?.continuation.resume(throwing: error); return false
                        }
                    }
                    // Attach to a transfer that survived task expiration instead of downloading twice.
                    if let existing = tasks.first(where: { $0.taskDescription == id && $0.state != .completed && $0.state != .canceling }) {
                        guard !discardedTasks.contains(existing.taskIdentifier) else {
                            waiters.removeValue(forKey: id)?.continuation.resume(throwing: CancellationError()); return
                        }
                        guard attach(existing) else { return }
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
                    guard attach(task) else { return }
                    task.taskDescription = id; task.resume()
                }
            }
        } onCancel: { [self] in cancel(id: id, keepDownload: token.keepsBackgroundDownload) }
    }
    func cancel(id: String, keepDownload: Bool) {
        lock.lock(); let waiter = waiters.removeValue(forKey: id)
        if !keepDownload, let taskID = waiter?.taskIdentifier { discardedTasks.insert(taskID) }
        lock.unlock()
        if !keepDownload {
            session.getAllTasks { [self] tasks in
                for task in tasks where task.taskDescription == id && task.taskIdentifier == waiter?.taskIdentifier {
                    lock.withLock { _ = discardedTasks.insert(task.taskIdentifier) }
                    task.cancel()
                }
            }
        }
        waiter?.continuation.resume(throwing: CancellationError())
    }
    private func tasks() async -> [URLSessionTask] {
        await withCheckedContinuation { continuation in session.getAllTasks { continuation.resume(returning: $0) } }
    }
    private func waitForCompletion(_ task: URLSessionTask) async {
        await withCheckedContinuation { continuation in
            lock.lock()
            if task.state == .completed { lock.unlock(); continuation.resume(); return }
            discardCompletions[task.taskIdentifier, default: []].append(continuation)
            lock.unlock()
        }
    }
    func discard(_ id: String) async throws {
        // Block new requests and late callbacks before cancelling or deleting anything.
        let waiter = lock.withLock { () -> Waiter? in
            discardCounts[id, default: 0] += 1
            for (taskID, videoID) in knownTasks where videoID == id { discardedTasks.insert(taskID) }
            return waiters.removeValue(forKey: id)
        }
        waiter?.continuation.resume(throwing: CancellationError())
        let transfers = (await tasks()).filter { $0.taskDescription == id }
        lock.withLock { for task in transfers { discardedTasks.insert(task.taskIdentifier) } }
        for task in transfers { task.cancel() }
        for task in transfers { await waitForCompletion(task) }
        try lock.withLock {
            defer {
                let remaining = (discardCounts[id] ?? 1) - 1
                discardCounts[id] = remaining > 0 ? remaining : nil
            }
            try cache.remove(id)
        }
    }
    func prune(keeping videoIDs: Set<String>) async throws {
        let transfers = await tasks()
        let transferring = transfers.compactMap(\.taskDescription).filter {
            $0.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil
        }
        for id in try cache.videoIDs().union(transferring).subtracting(videoIDs) { try await discard(id) }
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
        lock.lock(); defer { lock.unlock() }
        guard let id = downloadTask.taskDescription,
              discardCounts[id] == nil, !discardedTasks.contains(downloadTask.taskIdentifier) else { return }
        do {
            guard let response = downloadTask.response as? HTTPURLResponse else { throw AppFailure("다운로드 응답을 확인하지 못했습니다.") }
            guard [200, 206].contains(response.statusCode) else { throw HTTPDownloadFailure(status: response.statusCode) }
            guard response.url?.scheme?.lowercased() == "https", response.mimeType?.hasPrefix("text/") != true else { throw AppFailure("음원 파일을 받지 못했습니다.") }
            guard let directory = try cache.existingTransferDirectory(id) else { throw CancellationError() }
            let request = try JSONDecoder().decode(Request.self, from: Data(contentsOf: directory.appendingPathComponent("transfer.json")))
            guard request.id == id, request.taskIdentifier == nil || request.taskIdentifier == downloadTask.taskIdentifier else { throw CancellationError() }
            try cache.store(id, title: request.title, audio: location)
            try? FileManager.default.removeItem(at: directory.appendingPathComponent("resume.data"))
        } catch {
            failures[downloadTask.taskIdentifier] = error
        }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = task.taskDescription else { return }
        lock.lock()
        let taskWasDiscarded = discardedTasks.remove(task.taskIdentifier) != nil
        let discarded = discardCounts[id] != nil || taskWasDiscarded
        var result = failures.removeValue(forKey: task.taskIdentifier) ?? error
        if discarded { result = CancellationError() }
        if resumedTasks.remove(task.taskIdentifier) != nil, let http = result as? HTTPDownloadFailure,
           [401, 403].contains(http.status) { result = ResumedAudioDownloadFailure(underlying: http) }
        let waiter = waiters[id]?.taskIdentifier == task.taskIdentifier ? waiters.removeValue(forKey: id) : nil
        knownTasks.removeValue(forKey: task.taskIdentifier)
        if !discarded, let directory = try? cache.existingTransferDirectory(id),
           let metadata = try? Data(contentsOf: directory.appendingPathComponent("transfer.json")),
           let request = try? JSONDecoder().decode(Request.self, from: metadata),
           request.id == id, request.taskIdentifier == nil || request.taskIdentifier == task.taskIdentifier {
            let resume = directory.appendingPathComponent("resume.data")
            if let data = (error as NSError?)?.userInfo[NSURLSessionDownloadTaskResumeData] as? Data {
                try? data.write(to: resume, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } else { try? FileManager.default.removeItem(at: resume) }
        }
        let completions = discardCompletions.removeValue(forKey: task.taskIdentifier) ?? []
        lock.unlock()
        completions.forEach { $0.resume() }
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
