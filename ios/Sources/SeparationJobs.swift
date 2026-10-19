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
    default: detail = "음원 분리 중"
    }
    owner.report(step, detail, value)
}

enum SeparationWorker {
    static func run(source: SeparationSource, staging: URL, token: JobCancellation, downloadCache: YouTubeSourceCache? = nil,
                    report: @escaping @Sendable (String, String, Double?) -> Void) async throws -> (String, Int64) {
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
            while let data = try reader.read(upToCount: 65536), !data.isEmpty { try token.check(); try writer.write(contentsOf: data) }
            try writer.synchronize()
            title = url.deletingPathExtension().lastPathComponent
        case .youtube(let url):
            (input, title) = try await YouTubeDownload.download(url, directory: staging, token: token, cache: downloadCache, progress: report)
        }
        let downloadMs = Date().timeIntervalSince(downloadStarted) * 1000
        report("loading", "음원 분리 준비 중", 0.05)
        try token.check(); let model = try AudioFiles.verifyModel()
        report("decoding", "음원 처리 중", 0.08)
        let decoded = staging.appendingPathComponent("decoded.pcm")
        let decodeStarted = Date()
        let frames = try AudioFiles.decode(input, to: decoded, token: token)
        let decodeMs = Date().timeIntervalSince(decodeStarted) * 1000
        let progress = NativeProgressContext(token: token, report: report)
        report("separating", "음원 분리 중", 0.1)
        try token.check()
        try withExtendedLifetime(progress) {
            try AudioFiles.native { error, capacity in
                BandMixerSeparate(model.path, decoded.path, staging.path, token.handle, nativeProgress,
                    Unmanaged.passUnretained(progress).toOpaque(), error, capacity)
            }
        }
        try token.check()
        for stem in ["vocals", "drums", "bass", "other"] {
            try AudioFiles.validateFlac(staging.appendingPathComponent("\(stem).flac"), frames: frames)
            try FileManager.default.removeItem(at: staging.appendingPathComponent("\(stem).pcm"))
        }
        try FileManager.default.removeItem(at: decoded)
        try FileManager.default.removeItem(at: input)
        let performance = staging.appendingPathComponent("performance.json")
        var timings = try JSONSerialization.jsonObject(with: Data(contentsOf: performance)) as? [String: Any] ?? [:]
        timings["downloadMs"] = downloadMs; timings["decodeMs"] = decodeMs
        timings["totalMs"] = Date().timeIntervalSince(started) * 1000
        try JSONSerialization.data(withJSONObject: timings, options: [.prettyPrinted, .sortedKeys]).write(to: performance, options: .atomic)
        return (title.isEmpty ? "알 수 없는 곡" : title, frames)
    }
}

@MainActor
final class SeparationJobs {
    private let library: LibraryStore
    private var id: String?
    private var source: SeparationSource?
    private var token: JobCancellation?
    private var worker: Task<Void, Never>?
    private var operation: Task<(String, Int64), Error>?
    private var backgroundTask: BGTask?
    private var backgroundRequested = false
    private var backgroundRegistered = false
    private var stopReason: String?
    private var previousIdleSetting = false
    private var cleanupTask: UIBackgroundTaskIdentifier = .invalid
    private(set) var status = JobStatus()
    var onChange: (() -> Void)?
    var onRegistered: ((String) -> Void)?
    private var taskIdentifier: String { (Bundle.main.bundleIdentifier ?? "app.bandmixer.mk2") + ".separation" }

    init(library: LibraryStore) {
        self.library = library
        if library.recoveredInterruptedJob { status = JobStatus(stage: "cancelled", detail: "이전 미완료 작업을 정리했습니다. 원곡을 선택하거나 같은 유튜브 링크로 다시 시도해 주세요.") }
    }
    func registerBackgroundTask() {
        if #available(iOS 26.0, *) {
            let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: taskIdentifier, using: .main) { [weak self] task in
                Task { @MainActor in self?.accept(task) }
            }
            backgroundRegistered = registered
            if !registered { status = JobStatus(stage: "notice", detail: "백그라운드 작업 등록에 실패했습니다. 전경 처리로 실행합니다.") }
        }
    }
    func start(_ source: SeparationSource) throws {
        guard !status.active else { throw AppFailure("이미 다른 작업이 진행 중입니다.") }
        let token = try JobCancellation()
        self.token = token; self.source = source; id = UUID().uuidString
        stopReason = nil; backgroundRequested = false
        previousIdleSetting = UIApplication.shared.isIdleTimerDisabled
        UIApplication.shared.isIdleTimerDisabled = true
        status = JobStatus(active: true, stage: "starting", detail: "분리 작업을 준비하고 있습니다.")
        onChange?()
        if #available(iOS 26.0, *), backgroundRegistered {
            let request = BGContinuedProcessingTaskRequest(identifier: taskIdentifier, title: "BandMixer 음원 분리", subtitle: "유튜브·파일 음원을 4파트로 분리합니다.")
            request.strategy = .fail
            do { backgroundRequested = true; try BGTaskScheduler.shared.submit(request); return }
            catch { backgroundRequested = false; status.detail = "백그라운드 실행이 허용되지 않았습니다. 분리 중 화면을 유지해 주세요."; onChange?() }
        } else { status.detail = "이 기기에서는 분리 중 화면을 유지해 주세요."; onChange?() }
        beginWorker()
    }
    private func accept(_ task: BGTask) {
        guard status.active, backgroundRequested, worker == nil, token.map({ !BandMixerIsCancelled($0.handle) }) == true else { task.setTaskCompleted(success: false); return }
        guard #available(iOS 26.0, *), let continued = task as? BGContinuedProcessingTask else { task.setTaskCompleted(success: false); backgroundRequested = false; beginWorker(); return }
        backgroundTask = continued
        continued.progress.totalUnitCount = 1000
        continued.expirationHandler = { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.cancel(reason: "시스템이 백그라운드 작업을 중단했습니다. 중단 시점: \(self.status.detail)")
            }
        }
        status.detail = "백그라운드 분리를 시작합니다. 시스템 상황에 따라 중단될 수 있습니다."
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
                guard let self, self.id == id, self.status.active else { return }
                self.status = JobStatus(active: true, stage: stage,
                    detail: self.backgroundRequested ? detail : detail + " · 화면을 유지해 주세요.", progress: fraction)
                if #available(iOS 26.0, *), let task = self.backgroundTask as? BGContinuedProcessingTask {
                    if let fraction { task.progress.completedUnitCount = max(task.progress.completedUnitCount, Int64(min(0.99, max(0, fraction)) * 1000)) }
                    task.updateTitle("BandMixer 음원 분리", subtitle: detail)
                }
                self.onChange?()
            }
        }
        let downloadCache = YouTubeSourceCache(root: library.downloads)
        let operation = Task.detached(priority: .userInitiated) {
            try await SeparationWorker.run(source: source, staging: staging, token: token, downloadCache: downloadCache, report: report)
        }
        self.operation = operation
        worker = Task { [weak self] in
            do {
                let result = try await operation.value
                try token.check()
                guard let self, self.id == id else { return }
                let timingData = try Data(contentsOf: staging.appendingPathComponent("performance.json"))
                let timings = try JSONSerialization.jsonObject(with: timingData) as? [String: Any] ?? [:]
                let detail = String(format: "4파트 FLAC 저장 완료 · 다운로드 %.1f초 · 분리 %.1f초 · 전체 %.1f초",
                    (timings["downloadMs"] as? Double ?? 0) / 1000, (timings["separationTotalMs"] as? Double ?? 0) / 1000, (timings["totalMs"] as? Double ?? 0) / 1000)
                try self.library.register(id: id, title: result.0, duration: Double(result.1) / 44100, staging: staging)
                if case .youtube(let url) = source, let videoID = try? YouTubeDownload.videoID(url) { try? downloadCache.remove(videoID) }
                self.finish(id: id, success: true, detail: detail)
                self.onRegistered?(id)
            } catch {
                try? FileManager.default.removeItem(at: staging)
                var detail = self?.stopReason ?? error.localizedDescription
                if case .youtube(let url) = source, let videoID = try? YouTubeDownload.videoID(url), downloadCache.contains(videoID) {
                    detail += " · 다운로드한 음원은 보관했습니다. 같은 링크로 다시 시도하면 다운로드 없이 분리합니다."
                }
                self?.finish(id: id, success: false, detail: detail)
            }
        }
    }
    func didEnterBackground() {
        if status.active && !backgroundRequested {
            cleanupTask = UIApplication.shared.beginBackgroundTask(withName: "BandMixer 작업 정리") { [weak self] in
                Task { @MainActor in self?.endCleanupTime() }
            }
            cancel(reason: "백그라운드로 이동해 분리를 중단했습니다. 화면을 유지하고 다시 시도해 주세요.")
        }
    }
    func cancel(reason: String = "작업을 취소했습니다.") {
        guard let id, status.active else { return }
        stopReason = reason; token?.cancel(); operation?.cancel()
        status.detail = "작업을 중단하고 임시 파일을 정리하고 있습니다."; onChange?()
        if worker == nil {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: taskIdentifier)
            finish(id: id, success: false, detail: reason)
        }
    }
    private func finish(id: String, success: Bool, detail: String) {
        guard self.id == id else { return }
        if #available(iOS 26.0, *), let task = backgroundTask as? BGContinuedProcessingTask, success { task.progress.completedUnitCount = 1000 }
        backgroundTask?.setTaskCompleted(success: success); backgroundTask = nil
        self.id = nil; source = nil; token = nil; worker = nil; operation = nil; backgroundRequested = false
        endCleanupTime()
        UIApplication.shared.isIdleTimerDisabled = previousIdleSetting
        status = JobStatus(stage: success ? "complete" : (stopReason == nil ? "error" : "cancelled"), detail: detail, progress: success ? 1 : nil)
        onChange?()
    }
    private func endCleanupTime() {
        if cleanupTask != .invalid { UIApplication.shared.endBackgroundTask(cleanupTask); cleanupTask = .invalid }
    }
}
