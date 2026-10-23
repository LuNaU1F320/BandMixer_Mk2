import BackgroundTasks
import Foundation
import UIKit

enum SeparationSource: Sendable { case file(URL), youtube(String) }
private final class NativeProgressContext {
    let report: @Sendable (String, String, Double?) -> Void
    let token: JobCancellation
    init(token: JobCancellation, report: @escaping @Sendable (String, String, Double?) -> Void) { self.token = token; self.report = report }
}
private let nativeProgress: @convention(c) (UnsafeMutableRawPointer?, Double, UnsafePointer<CChar>?) -> Void = { context, value, stage in
    guard let context, let stage else { return }
    let owner = Unmanaged<NativeProgressContext>.fromOpaque(context).takeUnretainedValue()
    let step = String(cString: stage)
    let detail: String
    switch step {
    case "loading": detail = "음원 분리 준비 중"
    case "inferencing": detail = "음원 분리 중"
    case "writing": detail = "음원 저장 중"
    case "resuming": detail = "이전 작업에서 이어서 음원 분리 중"
    default: detail = "음원 분리 중"
    }
    owner.report(step, detail, value)
}

enum SeparationWorker {
    static func run(source: SeparationSource, staging: URL, token: JobCancellation, downloadCache: YouTubeSourceCache? = nil,
                    resumeRoot: URL? = nil, downloads: BackgroundAudioDownloads? = nil,
                    jobID: String? = nil,
                    report: @escaping @Sendable (String, String, Double?) -> Void) async throws -> (String, Int64, URL) {
        let started = Date()
        let downloadStarted = Date()
        let input: URL, title: String
        switch source {
        case .file(let url):
            report("importing", "선택한 음원을 준비하고 있습니다.", nil)
            let accessed = url.startAccessingSecurityScopedResource(); defer { if accessed { url.stopAccessingSecurityScopedResource() } }
            input = staging.appendingPathComponent("source").appendingPathExtension(url.pathExtension)
            let reader = try FileHandle(forReadingFrom: url); defer { try? reader.close() }
            guard FileManager.default.createFile(atPath: input.path, contents: nil) else { throw AppFailure("원곡을 준비할 수 없습니다.") }
            let writer = try FileHandle(forWritingTo: input); defer { try? writer.close() }
            while true {
                try token.check()
                let copied = try autoreleasepool { () throws -> Int in
                    let data = try reader.read(upToCount: 65536) ?? Data()
                    try writer.write(contentsOf: data); return data.count
                }
                if copied == 0 { break }
            }
            try writer.synchronize()
            title = url.deletingPathExtension().lastPathComponent
        case .youtube(let url):
            (input, title) = try await YouTubeDownload.download(url, directory: staging, token: token, cache: downloadCache, downloads: downloads, progress: report)
        }
        let downloadMs = Date().timeIntervalSince(downloadStarted) * 1000
        report("loading", "음원 분리 준비 중", 0.05)
        try token.check(); let model = try autoreleasepool { try AudioFiles.verifyModel() }
        report("decoding", "음원 처리 중", 0.08)
        let decoded = staging.appendingPathComponent("decoded.pcm")
        let decodeStarted = Date()
        let frames = try autoreleasepool { try AudioFiles.decode(input, to: decoded, token: token) }
        let decodeMs = Date().timeIntervalSince(decodeStarted) * 1000
        let resume = SeparationResumeCache(root: resumeRoot ?? staging.appendingPathComponent("resume"))
        let metadata = Bundle.main.resourceURL!.appendingPathComponent("models/model.json")
        let checkpoint = try resume.prepare(decoded: decoded, modelMetadata: metadata, token: token, jobID: jobID)
        let progress = NativeProgressContext(token: token, report: report)
        report("separating", "음원 분리 중", 0.1)
        try token.check()
        try autoreleasepool {
            try withExtendedLifetime(progress) {
                try AudioFiles.native { error, capacity in
                    BandMixerSeparatePcm(model.path, decoded.path, staging.path, checkpoint.path, ProcessInfo.processInfo.physicalMemory, token.handle, nativeProgress,
                        Unmanaged.passUnretained(progress).toOpaque(), error, capacity)
                }
            }
        }
        try token.check()
        let encodingStarted = Date()
        let verification = staging.appendingPathComponent("verify.pcm")
        defer { try? FileManager.default.removeItem(at: verification) }
        for (index, stem) in ["vocals", "drums", "bass", "other"].enumerated() {
            try token.check()
            report("writing", "\(stem) 압축 저장을 준비합니다.", 0.8 + Double(index) * 0.05)
            try autoreleasepool {
                let sourcePcm = checkpoint.appendingPathComponent("\(index).pcm")
                guard try AudioFiles.frames(sourcePcm) == frames else { throw AppFailure("분리 PCM 길이가 다릅니다.") }
                let target = staging.appendingPathComponent("\(stem).m4a")
                try AudioFiles.encodeAac(sourcePcm, to: target, token: token) { fraction in
                    report("writing", "음원 저장 중", 0.8 + (Double(index) + fraction * 0.9) * 0.05)
                }
                report("writing", "\(stem) 저장 결과를 확인합니다.", 0.8 + (Double(index) + 0.9) * 0.05)
                _ = try AudioFiles.decode(target, to: verification, token: token, expectedFrames: frames)
                try FileManager.default.removeItem(at: verification)
                report("writing", "음원 저장 중", 0.8 + Double(index + 1) * 0.05)
            }
        }
        try FileManager.default.removeItem(at: decoded)
        try FileManager.default.removeItem(at: input)
        let performance = staging.appendingPathComponent("performance.json")
        var timings = try JSONSerialization.jsonObject(with: Data(contentsOf: performance)) as? [String: Any] ?? [:]
        timings.removeValue(forKey: "flacMs")
        timings["aacMs"] = Date().timeIntervalSince(encodingStarted) * 1000
        timings["separationTotalMs"] = (timings["separationTotalMs"] as? Double ?? 0) + (timings["aacMs"] as? Double ?? 0)
        timings["stemBytes"] = try ["vocals", "drums", "bass", "other"].map {
            try staging.appendingPathComponent("\($0).m4a").resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        }
        timings["downloadMs"] = downloadMs; timings["decodeMs"] = decodeMs
        timings["totalMs"] = Date().timeIntervalSince(started) * 1000
        try JSONSerialization.data(withJSONObject: timings, options: [.prettyPrinted, .sortedKeys]).write(to: performance, options: .atomic)
        return (title.isEmpty ? "알 수 없는 곡" : title, frames, checkpoint)
    }
}

@MainActor
final class SeparationJobs {
    private let library: LibraryStore
    let backgroundDownloads: BackgroundAudioDownloads
    private var id: String?
    private var source: SeparationSource?
    private var token: JobCancellation?
    private var worker: Task<Void, Never>?
    private var operation: Task<(String, Int64, URL), Error>?
    private var backgroundTask: BGTask?
    private var backgroundRequested = false
    private var backgroundRegistered = false
    private var stopReason: String?
    private var discardCancelledWork = false
    private var previousIdleSetting = false
    private var cleanupTask: UIBackgroundTaskIdentifier = .invalid
    private var statusValue = JobStatus()
    private var youtubeQueue = YouTubeSeparationQueue()
    private var queueItemID: String?
    private var batchFailures = Set<String>()
    private let diagnostics = SeparationDiagnostics()
    private let progressUnitsPerSong: Int64 = 1_000_000
    var status: JobStatus {
        var value = statusValue
        let canAdd: Bool
        if case .file? = source { canAdd = false } else { canAdd = stopReason == nil || !statusValue.active }
        value.queue = YouTubeQueueSnapshot(items: youtubeQueue.items, paused: youtubeQueue.paused, canAdd: canAdd)
        return value
    }
    var onChange: (() -> Void)?
    var onRegistered: ((String) -> Void)?
    var onPreparingSeparation: (@MainActor () async -> Void)?
    private var taskIdentifier: String { (Bundle.main.bundleIdentifier ?? "app.bandmixer.mk2") + ".separation" }

    init(library: LibraryStore) {
        self.library = library
        backgroundDownloads = BackgroundAudioDownloads(cache: YouTubeSourceCache(root: library.downloads),
            identifier: (Bundle.main.bundleIdentifier ?? "app.bandmixer.mk2") + ".audio-downloads")
        if let data = try? Data(contentsOf: library.root.appendingPathComponent("youtube-queue.json")),
           var snapshot = try? JSONDecoder().decode(YouTubeQueueSnapshot.self, from: data) {
            var seen = Set<String>()
            snapshot.items = snapshot.items.filter {
                UUID(uuidString: $0.id) != nil && (try? YouTubeDownload.videoID($0.url)) != nil && seen.insert($0.id).inserted
            }
            youtubeQueue.restore(snapshot, completedIDs: Set(library.snapshot.tracks.map(\.id)))
        }
        if library.recoveredInterruptedJob { statusValue = JobStatus(stage: "cancelled", detail: "이전 작업이 완료되지 않았습니다. 같은 음원을 다시 선택하면 보관된 완료 구간부터 이어서 처리합니다.") }
    }
    func registerBackgroundTask() {
        if #available(iOS 26.0, *) {
            let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: taskIdentifier, using: .main) { [weak self] task in
                Task { @MainActor in self?.accept(task) }
            }
            backgroundRegistered = registered
            if !registered { statusValue = JobStatus(stage: "notice", detail: "백그라운드 작업 등록에 실패했습니다. 전경 처리로 실행합니다.") }
        }
    }
    func enqueueYouTube(_ text: String) throws {
        guard UIApplication.shared.applicationState == .active else { throw AppFailure("앱을 연 상태에서 대기열에 추가해 주세요.") }
        if case .file? = source { throw AppFailure("파일 분리가 끝난 뒤 유튜브 대기열을 시작해 주세요.") }
        guard stopReason == nil || !statusValue.active else { throw AppFailure("작업 중단이 끝난 뒤 추가해 주세요.") }
        let urls = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !urls.isEmpty else { throw AppFailure("유튜브 링크를 입력해 주세요.") }
        // Validate the entire submission before adding any entry.
        let entries = try urls.map { url in (url: url, title: "YouTube \(try YouTubeDownload.videoID(url))") }
        youtubeQueue.append(entries)
        persistQueue()
        updateQueueProgress()
        onChange?()
        if !statusValue.active { startQueuedYouTube() }
    }
    private func retainedVideoIDs(excluding jobID: String? = nil) -> Set<String> {
        Set(youtubeQueue.items.filter { $0.id != jobID && $0.state != .complete }.compactMap { try? YouTubeDownload.videoID($0.url) })
    }
    func removeQueuedYouTube(_ id: String) async throws {
        guard let item = youtubeQueue.items.first(where: { $0.id == id && $0.state != .running && $0.state != .complete }) else { return }
        youtubeQueue.remove(id); batchFailures.remove(id); persistQueue(); updateQueueProgress()
        defer { onChange?() }
        try await removeCancelledCaches(jobID: id, source: .youtube(item.url))
        if !statusValue.active && youtubeQueue.items.allSatisfy({ $0.state == .complete }) { statusValue = JobStatus() }
    }
    func retryQueuedYouTube(_ id: String) throws {
        guard UIApplication.shared.applicationState == .active, stopReason == nil || !statusValue.active else { throw AppFailure("앱을 연 상태에서 다시 시도해 주세요.") }
        if case .file? = source { throw AppFailure("현재 작업이 끝난 뒤 다시 시도해 주세요.") }
        guard youtubeQueue.retry(id) else { return }
        youtubeQueue.resume(); persistQueue(); onChange?()
        if !statusValue.active { startQueuedYouTube() }
    }
    private func persistQueue() {
        let file = library.root.appendingPathComponent("youtube-queue.json")
        do {
            if youtubeQueue.items.allSatisfy({ $0.state == .complete }) {
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            } else {
                try JSONEncoder().encode(YouTubeQueueSnapshot(items: youtubeQueue.items, paused: youtubeQueue.paused)).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
        } catch { diagnostics.update(stage: statusValue.stage, detail: "대기열 저장 실패: \(error.localizedDescription)") }
    }
    func resumeYouTubeQueue() throws {
        guard !statusValue.active, UIApplication.shared.applicationState == .active else { throw AppFailure("앱에서 현재 작업이 끝난 뒤 다시 시작해 주세요.") }
        youtubeQueue.resume(); persistQueue(); startQueuedYouTube()
    }
    private func startQueuedYouTube() {
        while let item = youtubeQueue.takeNext() {
            queueItemID = item.id
            persistQueue()
            do { try start(.youtube(item.url)); return }
            catch { youtubeQueue.finish(item.id, state: .failed, detail: JobFailureMessage.text(error)); queueItemID = nil
                persistQueue(); statusValue = JobStatus(stage: "error", detail: JobFailureMessage.text(error)) }
        }
        onChange?()
    }
    private func updateQueueProgress(_ fraction: Double = 0) {
        if #available(iOS 26.0, *), let task = backgroundTask as? BGContinuedProcessingTask, queueItemID != nil {
            task.progress.totalUnitCount = Int64(max(1, youtubeQueue.items.count)) * progressUnitsPerSong
            task.progress.completedUnitCount = min(task.progress.totalUnitCount, max(task.progress.completedUnitCount, Int64(youtubeQueue.finishedCount) * progressUnitsPerSong + Int64(min(0.99, max(0, fraction)) * Double(progressUnitsPerSong))))
        }
    }
    func start(_ source: SeparationSource) throws {
        guard !statusValue.active else { throw AppFailure("이미 다른 작업이 진행 중입니다.") }
        guard queueItemID != nil || youtubeQueue.waitingCount == 0 else { throw AppFailure("유튜브 대기열을 먼저 처리하거나 비워 주세요.") }
        let token = try JobCancellation()
        self.token = token; self.source = source; id = queueItemID ?? UUID().uuidString
        stopReason = nil; discardCancelledWork = false; backgroundRequested = false
        batchFailures.removeAll()
        previousIdleSetting = UIApplication.shared.isIdleTimerDisabled
        UIApplication.shared.isIdleTimerDisabled = true
        statusValue = JobStatus(active: true, stage: "starting", detail: "분리 작업을 준비하고 있습니다.")
        diagnostics.start()
        onChange?()
        if #available(iOS 26.0, *), backgroundRegistered {
            let request = BGContinuedProcessingTaskRequest(identifier: taskIdentifier, title: "BandMixer 음원 분리", subtitle: "유튜브·파일 음원을 4파트로 분리합니다.")
            request.strategy = .fail
            do { backgroundRequested = true; try BGTaskScheduler.shared.submit(request); return }
            catch { backgroundRequested = false; diagnostics.update(stage: "background-rejected", detail: error.localizedDescription); statusValue.detail = "백그라운드 실행이 허용되지 않았습니다. 분리 중 화면을 유지해 주세요."; onChange?() }
        } else { statusValue.detail = "이 기기에서는 분리 중 화면을 유지해 주세요."; onChange?() }
        beginWorker()
    }
    private func accept(_ task: BGTask) {
        guard statusValue.active, backgroundRequested, worker == nil, token.map({ !BandMixerIsCancelled($0.handle) }) == true else { task.setTaskCompleted(success: false); return }
        guard #available(iOS 26.0, *), let continued = task as? BGContinuedProcessingTask else { task.setTaskCompleted(success: false); backgroundRequested = false; beginWorker(); return }
        backgroundTask = continued
        continued.progress.totalUnitCount = queueItemID == nil ? progressUnitsPerSong : Int64(max(1, youtubeQueue.items.count)) * progressUnitsPerSong
        continued.expirationHandler = { [weak self, weak continued] in
            Task { @MainActor in
                guard let self, let continued, self.backgroundTask === continued else { return }
                self.diagnostics.note("background-expiration-or-user-stop")
                self.cancel(reason: "백그라운드 작업이 중단됐습니다. 다시 시도해 주세요.", keepDownload: true)
                // Acknowledge expiration once; HTTP completion belongs to URLSession.
                if self.backgroundTask === continued {
                    continued.setTaskCompleted(success: false)
                    self.backgroundTask = nil; self.backgroundRequested = false
                }
            }
        }
        statusValue.detail = "백그라운드 분리를 시작합니다. 시스템 상황에 따라 중단될 수 있습니다."
        diagnostics.note("background-accepted")
        onChange?(); beginWorker()
    }
    private func beginWorker() {
        guard let id, let source, let token, worker == nil else { return }
        let staging = library.pending.appendingPathComponent(id, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: staging.path)
            try Data().write(to: staging.appendingPathComponent(".incomplete"))
        } catch { try? FileManager.default.removeItem(at: staging); finish(id: id, success: false, detail: error.localizedDescription); return }
        let report: @Sendable (String, String, Double?) -> Void = { [weak self] stage, detail, fraction in
            Task { @MainActor in
                guard let self, self.id == id, self.statusValue.active, self.stopReason == nil else { return }
                self.statusValue = JobStatus(active: true, stage: stage,
                    detail: self.backgroundRequested ? detail : detail + " · 화면을 유지해 주세요.", progress: fraction)
                self.diagnostics.update(stage: stage, detail: detail, progress: fraction)
                if #available(iOS 26.0, *), let task = self.backgroundTask as? BGContinuedProcessingTask {
                    if self.queueItemID != nil { self.updateQueueProgress(fraction ?? 0) }
                    else if let fraction { task.progress.completedUnitCount = max(task.progress.completedUnitCount, Int64(min(0.99, max(0, fraction)) * Double(self.progressUnitsPerSong))) }
                    task.updateTitle("BandMixer 음원 분리", subtitle: detail)
                }
                self.onChange?()
            }
        }
        let downloadCache = YouTubeSourceCache(root: library.downloads)
        let resumeRoot = library.root.appendingPathComponent(".resume", isDirectory: true)
        let downloads = backgroundDownloads
        worker = Task { [weak self] in
            do {
                guard let self else { return }
                await self.onPreparingSeparation?()
                try token.check()
                try await downloads.prune(keeping: self.retainedVideoIDs())
                try token.check()
                let operation = Task.detached(priority: .userInitiated) {
                    try await SeparationWorker.run(source: source, staging: staging, token: token, downloadCache: downloadCache, resumeRoot: resumeRoot, downloads: downloads, jobID: id, report: report)
                }
                self.operation = operation
                let result = try await operation.value
                try token.check()
                guard self.id == id else { return }
                let timingData = try Data(contentsOf: staging.appendingPathComponent("performance.json"))
                let timings = try JSONSerialization.jsonObject(with: timingData) as? [String: Any] ?? [:]
                let detail = String(format: "4파트 AAC 저장 완료 · 다운로드 %.1f초 · 분리 %.1f초 · 전체 %.1f초",
                    (timings["downloadMs"] as? Double ?? 0) / 1000, (timings["separationTotalMs"] as? Double ?? 0) / 1000, (timings["totalMs"] as? Double ?? 0) / 1000)
                try self.library.register(id: id, title: result.0, duration: Double(result.1) / 44100, staging: staging, sourceFrames: result.1)
                try? FileManager.default.removeItem(at: result.2)
                if case .youtube(let url) = source, let videoID = try? YouTubeDownload.videoID(url) { try? downloadCache.remove(videoID) }
                self.finish(id: id, success: true, detail: detail, title: result.0)
                self.onRegistered?(id)
            } catch {
                guard let self, self.id == id else { return }
                var detail = self.stopReason ?? JobFailureMessage.text(error)
                var diagnostic = JobFailureMessage.diagnostic(error)
                if self.discardCancelledWork {
                    do { try await self.removeCancelledCaches(jobID: id, source: source) }
                    catch { detail = "작업은 중단됐지만 임시 캐시 정리에 실패했습니다."; diagnostic += " · " + JobFailureMessage.diagnostic(error) }
                } else { try? FileManager.default.removeItem(at: staging) }
                self.finish(id: id, success: false, detail: detail, diagnosticDetail: diagnostic)
            }
        }
    }
    func didEnterBackground() {
        diagnostics.note("entered-background")
        if statusValue.active && !backgroundRequested && stopReason == nil {
            cleanupTask = UIApplication.shared.beginBackgroundTask(withName: "BandMixer 작업 정리") { [weak self] in
                Task { @MainActor in self?.endCleanupTime() }
            }
            cancel(reason: "화면이 닫혀 작업이 중단됐습니다.", keepDownload: true)
        }
    }
    func didReceiveMemoryWarning() {
        guard statusValue.active else { return }
        diagnostics.memoryWarning()
        cancel(reason: "메모리가 부족해 작업을 중단했습니다.", keepDownload: true)
    }
    func cancel(reason: String = "작업을 중단했습니다.", keepDownload: Bool = false) {
        guard let id, statusValue.active else { return }
        if queueItemID != nil { youtubeQueue.pause(); persistQueue() }
        if stopReason == nil || !keepDownload { stopReason = reason }
        discardCancelledWork = discardCancelledWork || !keepDownload
        token?.cancel(keepDownload: keepDownload && !discardCancelledWork); operation?.cancel()
        diagnostics.update(stage: "cancelling", detail: reason)
        statusValue.detail = "작업을 중단하고 임시 파일을 정리하고 있습니다."; onChange?()
        if worker == nil {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: taskIdentifier)
            let source = self.source
            worker = Task { [weak self] in
                guard let self else { return }
                do {
                    if self.discardCancelledWork { try await self.removeCancelledCaches(jobID: id, source: source) }
                    self.finish(id: id, success: false, detail: self.stopReason ?? reason)
                } catch {
                    self.finish(id: id, success: false, detail: "작업은 중단됐지만 임시 캐시 정리에 실패했습니다.", diagnosticDetail: JobFailureMessage.diagnostic(error))
                }
            }
        }
    }
    private func removeCancelledCaches(jobID: String, source: SeparationSource?) async throws {
        var errors: [String] = []
        if case .youtube(let url)? = source, let videoID = try? YouTubeDownload.videoID(url), !retainedVideoIDs(excluding: jobID).contains(videoID) {
            do { try await backgroundDownloads.discard(videoID) } catch { errors.append(error.localizedDescription) }
        }
        do { try SeparationResumeCache(root: library.root.appendingPathComponent(".resume")).remove(jobID: jobID) }
        catch { errors.append(error.localizedDescription) }
        let staging = library.pending.appendingPathComponent(jobID)
        do { if FileManager.default.fileExists(atPath: staging.path) { try FileManager.default.removeItem(at: staging) } }
        catch { errors.append(error.localizedDescription) }
        do { try await backgroundDownloads.prune(keeping: retainedVideoIDs()) }
        catch { errors.append(error.localizedDescription) }
        if !errors.isEmpty { throw AppFailure(errors.joined(separator: " · ")) }
    }
    private func finish(id: String, success: Bool, detail: String, title: String? = nil, diagnosticDetail: String? = nil) {
        guard self.id == id else { return }
        let stopped = stopReason != nil
        diagnostics.finish(outcome: stopped ? "cancelled" : (success ? "complete" : "failed"), detail: diagnosticDetail.map { detail + " · " + $0 } ?? detail)
        let wasQueued = queueItemID != nil
        if let item = queueItemID {
            if success { batchFailures.remove(item) } else { batchFailures.insert(item) }
            youtubeQueue.finish(item, state: stopped ? .cancelled : (success ? .complete : .failed), title: title, detail: detail)
            persistQueue()
        }
        queueItemID = nil
        self.id = nil; source = nil; token = nil; worker = nil; operation = nil
        // Keep one continued-processing task alive across the user-submitted batch.
        if wasQueued && !stopped && !youtubeQueue.paused && youtubeQueue.waitingCount > 0 &&
            (backgroundTask != nil || UIApplication.shared.applicationState != .background) {
            while let next = youtubeQueue.takeNext() {
                do {
                    token = try JobCancellation(); source = .youtube(next.url)
                    self.id = next.id; queueItemID = next.id
                    persistQueue()
                    statusValue = JobStatus(active: true, stage: "starting", detail: "다음 음원을 준비하고 있습니다.")
                    diagnostics.start()
                    updateQueueProgress(); onChange?()
                    let nextID = self.id
                    Task { @MainActor [weak self] in
                        guard let self, self.id == nextID else { return }
                        self.beginWorker()
                    }
                    return
                } catch { batchFailures.insert(next.id); youtubeQueue.finish(next.id, state: .failed, detail: JobFailureMessage.text(error)); persistQueue() }
            }
        }
        if wasQueued && youtubeQueue.waitingCount > 0 { youtubeQueue.pause(); persistQueue() }
        let completedSuccessfully = success && (!wasQueued || batchFailures.isEmpty)
        if #available(iOS 26.0, *), let task = backgroundTask as? BGContinuedProcessingTask, completedSuccessfully {
            task.progress.completedUnitCount = task.progress.totalUnitCount
        }
        backgroundTask?.setTaskCompleted(success: completedSuccessfully); backgroundTask = nil
        backgroundRequested = false
        endCleanupTime()
        UIApplication.shared.isIdleTimerDisabled = previousIdleSetting
        let finalDetail = wasQueued && !stopped && !batchFailures.isEmpty ? "실패한 곡을 다시 시도해 주세요." : detail
        statusValue = JobStatus(stage: stopped ? "cancelled" : (completedSuccessfully ? "complete" : "error"), detail: finalDetail, progress: completedSuccessfully ? 1 : nil)
        onChange?()
    }
    private func endCleanupTime() {
        if cleanupTask != .invalid { UIApplication.shared.endBackgroundTask(cleanupTask); cleanupTask = .invalid }
    }
}
