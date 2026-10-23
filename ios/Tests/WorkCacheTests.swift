import Foundation
import XCTest
@testable import BandMixer

@MainActor
final class WorkCacheTests: XCTestCase {
    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
    private func checkpoint(_ root: URL, jobID: String) throws -> URL {
        let input = root.appendingPathComponent("input.pcm")
        let model = root.appendingPathComponent("model.json")
        try Data([1, 2, 3, 4]).write(to: input)
        try Data("model".utf8).write(to: model)
        return try SeparationResumeCache(root: root.appendingPathComponent(".resume"))
            .prepare(decoded: input, modelMetadata: model, token: JobCancellation(), jobID: jobID)
    }
    private func cachedAudio(_ cache: YouTubeSourceCache, id: String, source: URL) throws {
        try Data(repeating: 7, count: 4096).write(to: source)
        try cache.store(id, title: id, audio: source)
    }
    func testCheckpointOwnershipAllowsRetryAndPreventsDeletingAnotherJob() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let first = UUID().uuidString, second = UUID().uuidString
        let cache = SeparationResumeCache(root: root.appendingPathComponent(".resume"))
        let folder = try checkpoint(root, jobID: first)
        let progress = folder.appendingPathComponent("progress")
        try Data("1 1 1".utf8).write(to: progress)
        XCTAssertEqual(try checkpoint(root, jobID: second), folder)
        XCTAssertTrue(FileManager.default.fileExists(atPath: progress.path))
        try cache.remove(jobID: first)
        XCTAssertTrue(FileManager.default.fileExists(atPath: progress.path))
        try cache.remove(jobID: second)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("input.pcm").path))
        XCTAssertThrowsError(try cache.remove(jobID: "../outside"))
    }
    func testLegacyCheckpointIsAdoptedWithoutChangingItsContentKey() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let input = root.appendingPathComponent("input.pcm"), model = root.appendingPathComponent("model.json")
        try Data([1, 2, 3, 4]).write(to: input); try Data("model".utf8).write(to: model)
        let cache = SeparationResumeCache(root: root.appendingPathComponent(".resume"))
        let legacy = try cache.prepare(decoded: input, modelMetadata: model, token: JobCancellation())
        try Data("v1 checkpoint".utf8).write(to: legacy.appendingPathComponent("progress"))
        let owner = UUID().uuidString
        XCTAssertEqual(try cache.prepare(decoded: input, modelMetadata: model, token: JobCancellation(), jobID: owner), legacy)
        XCTAssertEqual(try String(contentsOf: legacy.appendingPathComponent("progress")), "v1 checkpoint")
        try cache.remove(jobID: owner)
        XCTAssertFalse(FileManager.default.fileExists(atPath: legacy.path))
    }
    func testCacheCleanupRejectsSymlinkOutsideItsRoot() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let cache = YouTubeSourceCache(root: root.appendingPathComponent(".downloads"))
        try FileManager.default.createDirectory(at: cache.root, withIntermediateDirectories: true)
        let outside = root.appendingPathComponent("completed")
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        let song = outside.appendingPathComponent("song.m4a")
        try Data("keep".utf8).write(to: song)
        try FileManager.default.createSymbolicLink(at: cache.root.appendingPathComponent("jNQXAC9IVRw"), withDestinationURL: outside)
        XCTAssertTrue(try cache.videoIDs().isEmpty)
        XCTAssertThrowsError(try cache.remove("jNQXAC9IVRw"))
        XCTAssertEqual(try String(contentsOf: song), "keep")
    }
    func testDiscardRemovesAllDownloadFilesAndLateCallbacksCannotRecreateThem() async throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let cache = YouTubeSourceCache(root: root.appendingPathComponent(".downloads"))
        let id = "jNQXAC9IVRw", keep = "abcdefghijk"
        try cachedAudio(cache, id: id, source: root.appendingPathComponent("source.m4a"))
        try cachedAudio(cache, id: keep, source: root.appendingPathComponent("other.m4a"))
        let transfer = try cache.transferDirectory(id)
        try Data("resume".utf8).write(to: transfer.appendingPathComponent("resume.data"))
        let downloads = BackgroundAudioDownloads(cache: cache, identifier: "app.bandmixer.mk2.test-discard.\(UUID().uuidString)")
        defer { downloads.finish() }
        try await downloads.discard(id)
        XCTAssertFalse(FileManager.default.fileExists(atPath: transfer.path))
        XCTAssertTrue(cache.contains(keep))

        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let task = session.downloadTask(with: URL(string: "https://example.invalid/audio.m4a")!)
        task.taskDescription = id
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled,
            userInfo: [NSURLSessionDownloadTaskResumeData: Data("late resume".utf8)])
        downloads.urlSession(session, downloadTask: task, didFinishDownloadingTo: root.appendingPathComponent("source.m4a"))
        downloads.urlSession(session, task: task, didCompleteWithError: error)
        XCTAssertFalse(FileManager.default.fileExists(atPath: transfer.path))

        // A callback from an older task must not mutate a new transfer for the same video.
        let next = try cache.transferDirectory(id)
        try JSONSerialization.data(withJSONObject: ["id": id, "title": id, "taskIdentifier": task.taskIdentifier + 1])
            .write(to: next.appendingPathComponent("transfer.json"))
        downloads.urlSession(session, task: task, didCompleteWithError: error)
        XCTAssertFalse(FileManager.default.fileExists(atPath: next.appendingPathComponent("resume.data").path))
    }
    func testOrphanDownloadPruningKeepsReferencedQueueEntries() async throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let cache = YouTubeSourceCache(root: root.appendingPathComponent(".downloads"))
        for id in ["jNQXAC9IVRw", "abcdefghijk"] {
            try cachedAudio(cache, id: id, source: root.appendingPathComponent("source.m4a"))
        }
        let downloads = BackgroundAudioDownloads(cache: cache, identifier: "app.bandmixer.mk2.test-prune.\(UUID().uuidString)")
        defer { downloads.finish() }
        try await downloads.prune(keeping: ["abcdefghijk"])
        XCTAssertEqual(try cache.videoIDs(), ["abcdefghijk"])
    }
    func testRemovingFailedQueueEntryDeletesDownloadAndOwnedCheckpoint() async throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let library = try LibraryStore(root: root)
        let id = UUID().uuidString, video = "jNQXAC9IVRw"
        let item = YouTubeQueueItem(id: id, url: "https://youtu.be/\(video)", title: "retry", state: .failed)
        try JSONEncoder().encode(YouTubeQueueSnapshot(items: [item], paused: true))
            .write(to: root.appendingPathComponent("youtube-queue.json"))
        let resume = try checkpoint(root, jobID: id)
        let cache = YouTubeSourceCache(root: library.downloads)
        try cachedAudio(cache, id: video, source: root.appendingPathComponent("original.m4a"))
        let jobs = SeparationJobs(library: library); defer { jobs.backgroundDownloads.finish() }
        try await jobs.removeQueuedYouTube(id)
        XCTAssertFalse(cache.contains(video))
        XCTAssertFalse(FileManager.default.fileExists(atPath: resume.path))
        XCTAssertTrue(jobs.status.queue?.items.isEmpty == true)
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("original.m4a").path))
    }
    func testExplicitCancelCleansOnlyAfterPreparationStopsAndMemoryStopKeepsResume() async throws {
        for mode in ["manual", "memory", "memoryThenManual"] {
            let preserve = mode == "memory"
            let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
            let library = try LibraryStore(root: root)
            let jobs = SeparationJobs(library: library); defer { jobs.backgroundDownloads.finish() }
            let entered = expectation(description: "preparation")
            var release: CheckedContinuation<Void, Never>?
            jobs.onPreparingSeparation = {
                await withCheckedContinuation { continuation in release = continuation; entered.fulfill() }
            }
            try jobs.start(.file(root.appendingPathComponent("input.pcm")))
            await fulfillment(of: [entered], timeout: 5)
            let staging = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: library.pending, includingPropertiesForKeys: nil).first)
            let resume = try checkpoint(root, jobID: staging.lastPathComponent)
            if mode != "manual" { jobs.didReceiveMemoryWarning() }
            if !preserve { jobs.cancel(); jobs.didReceiveMemoryWarning() }
            XCTAssertTrue(jobs.status.active, "cleanup must wait for the writer to stop")
            XCTAssertTrue(FileManager.default.fileExists(atPath: resume.path))
            release?.resume()
            for _ in 0..<250 where jobs.status.active { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertFalse(jobs.status.active)
            XCTAssertEqual(jobs.status.stage, "cancelled")
            XCTAssertFalse(FileManager.default.fileExists(atPath: staging.path))
            XCTAssertEqual(FileManager.default.fileExists(atPath: resume.path), preserve)
            XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("input.pcm").path))
        }
    }
    func testCancellingCurrentSongKeepsWaitingSongsAndTheirDownloads() async throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let library = try LibraryStore(root: root)
        let current = YouTubeQueueItem(id: UUID().uuidString, url: "https://youtu.be/jNQXAC9IVRw", title: "current", state: .waiting)
        let waiting = YouTubeQueueItem(id: UUID().uuidString, url: "https://youtu.be/abcdefghijk", title: "waiting", state: .waiting)
        try JSONEncoder().encode(YouTubeQueueSnapshot(items: [current, waiting], paused: true))
            .write(to: root.appendingPathComponent("youtube-queue.json"))
        let cache = YouTubeSourceCache(root: library.downloads)
        try cachedAudio(cache, id: "jNQXAC9IVRw", source: root.appendingPathComponent("current.m4a"))
        try cachedAudio(cache, id: "abcdefghijk", source: root.appendingPathComponent("waiting.m4a"))
        let jobs = SeparationJobs(library: library); defer { jobs.backgroundDownloads.finish() }
        let entered = expectation(description: "queue preparation")
        var release: CheckedContinuation<Void, Never>?
        jobs.onPreparingSeparation = {
            await withCheckedContinuation { continuation in release = continuation; entered.fulfill() }
        }
        try jobs.resumeYouTubeQueue()
        await fulfillment(of: [entered], timeout: 5)
        let resume = try checkpoint(root, jobID: current.id)
        jobs.cancel(); release?.resume()
        for _ in 0..<250 where jobs.status.active { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(jobs.status.active)
        XCTAssertFalse(cache.contains("jNQXAC9IVRw"))
        XCTAssertTrue(cache.contains("abcdefghijk"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: resume.path))
        XCTAssertEqual(jobs.status.queue?.items.first(where: { $0.id == current.id })?.state, .cancelled)
        XCTAssertEqual(jobs.status.queue?.items.first(where: { $0.id == waiting.id })?.state, .waiting)
        XCTAssertEqual(jobs.status.queue?.paused, true)
    }
    func testPreparingForSeparationCancelsAndJoinsPlaybackDecode() async throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let pcm = root.appendingPathComponent("source.pcm")
        try Data(repeating: 0, count: 44100 * 4).write(to: pcm)
        let token = try JobCancellation()
        var files: [URL] = []
        for index in 0..<4 {
            let file = root.appendingPathComponent("\(index).flac")
            try AudioFiles.native { BandMixerEncodeFlac(pcm.path, file.path, token.handle, $0, $1) }
            files.append(file)
        }
        let player = StemPlayer()
        let loading = Task { await player.load(files, settings: TrackSettings(), master: 1) }
        await Task.yield()
        await player.prepareForSeparation()
        await loading.value
        XCTAssertFalse(player.snapshot().ready)
    }
    func testDiagnosticSnapshotsDistinguishAacInitializationAndVerification() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let diagnostics = SeparationDiagnostics(directory: root)
        diagnostics.start()
        diagnostics.update(stage: "writing", detail: "encoding")
        diagnostics.update(stage: "writing", detail: "verifying")
        diagnostics.memoryWarning()
        diagnostics.finish(outcome: "cancelled", detail: "memory")
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("last-job.json"))) as? [String: Any])
        let samples = try XCTUnwrap(json["samples"] as? [[String: Any]])
        XCTAssertTrue(samples.contains { $0["detail"] as? String == "encoding" })
        XCTAssertTrue(samples.contains { $0["detail"] as? String == "verifying" })
    }
}
