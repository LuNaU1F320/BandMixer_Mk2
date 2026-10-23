import XCTest
import UIKit
import WebKit
import ImageIO
import UniformTypeIdentifiers
import AudioToolbox
@testable import BandMixer

@MainActor
final class AppTests: XCTestCase {
    private func aacStorage(_ url: URL) throws -> (fileBytes: Int, payloadBytes: UInt64, bitRate: UInt32) {
        var opened: AudioFileID?
        guard AudioFileOpenURL(url as CFURL, .readPermission, 0, &opened) == noErr, let file = opened else {
            throw AppFailure("AAC 저장 크기를 읽을 수 없습니다.")
        }
        defer { AudioFileClose(file) }
        var payload: UInt64 = 0
        var size = UInt32(MemoryLayout<UInt64>.size)
        XCTAssertEqual(AudioFileGetProperty(file, kAudioFilePropertyAudioDataByteCount, &size, &payload), noErr)
        var bitRate: UInt32 = 0
        size = UInt32(MemoryLayout<UInt32>.size)
        XCTAssertEqual(AudioFileGetProperty(file, kAudioFilePropertyBitRate, &size, &bitRate), noErr)
        return (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0, payload, bitRate)
    }
    func testAacRepresentativeDurationStorageAndLength() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let count = 44100 * 30 + 37
        var samples = [Int16](repeating: 0, count: count * 2)
        for frame in 0..<count {
            let time = Double(frame) / 44100
            samples[frame * 2] = Int16(sin(2 * .pi * (220 * time + time * time)) * 12000)
            samples[frame * 2 + 1] = Int16(sin(2 * .pi * 660 * time) * 12000)
        }
        let pcm = root.appendingPathComponent("source.pcm")
        try samples.withUnsafeBytes { try Data($0).write(to: pcm) }
        let encoded = root.appendingPathComponent("long.m4a")
        let token = try JobCancellation()
        try AudioFiles.encodeAac(pcm, to: encoded, token: token)
        let storage = try aacStorage(encoded)
        let seconds = Double(count) / 44100
        XCTAssertGreaterThan(storage.bitRate, 0)
        XCTAssertLessThanOrEqual(storage.bitRate, 160000)
        XCTAssertLessThanOrEqual(Double(storage.payloadBytes), seconds * 20000 + 4096)
        XCTAssertLessThanOrEqual(storage.fileBytes - Int(storage.payloadBytes), 80 * 1024)
        XCTAssertEqual(try AudioFiles.decode(encoded, to: root.appendingPathComponent("decoded.pcm"), token: token, expectedFrames: Int64(count)), Int64(count))
        print("AAC_STORAGE seconds=\(seconds) fileBytes=\(storage.fileBytes) payloadBytes=\(storage.payloadBytes) bitRate=\(storage.bitRate)")
    }
    func testAacFrameBoundariesAlignmentAndRegistration() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let token = try JobCancellation()
        var lastEncoded: URL!
        for count in [1, 1023, 1024, 1025, 176437] {
            var samples = [Int16](repeating: 0, count: count * 2)
            if count > 8192 {
                for frame in [2048, count - 2048] {
                    samples[frame * 2] = 24000; samples[frame * 2 + 1] = -24000
                }
            } else { samples[0] = 12000; samples[1] = -12000 }
            let pcm = root.appendingPathComponent("\(count).pcm")
            try samples.withUnsafeBytes { try Data($0).write(to: pcm) }
            let encoded = root.appendingPathComponent("\(count).m4a")
            try AudioFiles.encodeAac(pcm, to: encoded, token: token)
            try AudioFiles.validateAac(encoded, frames: Int64(count))
            let decoded = root.appendingPathComponent("decoded.pcm")
            XCTAssertEqual(try AudioFiles.decode(encoded, to: decoded, token: token, expectedFrames: Int64(count)), Int64(count))
            XCTAssertThrowsError(try AudioFiles.validateAac(encoded, frames: Int64(count + 1)))
            if count > 8192 {
                let actual = try Data(contentsOf: decoded)
                for frame in [2048, count - 2048] {
                    let peak = ((frame - 128)...(frame + 128)).max { a, b in
                        actual.withUnsafeBytes { bytes in
                            abs(Int(bytes.loadUnaligned(fromByteOffset: a * 4, as: Int16.self))) <
                                abs(Int(bytes.loadUnaligned(fromByteOffset: b * 4, as: Int16.self)))
                        }
                    }!
                    XCTAssertLessThanOrEqual(abs(peak - frame), 1, "AAC priming must not shift the source")
                }
            }
            lastEncoded = encoded
        }
        let store = try LibraryStore(root: root.appendingPathComponent("library"))
        let id = UUID().uuidString
        let staging = store.pending.appendingPathComponent(id)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        for stem in ["vocals", "drums", "bass", "other"] {
            try FileManager.default.copyItem(at: lastEncoded, to: staging.appendingPathComponent("\(stem).m4a"))
        }
        try store.register(id: id, title: "AAC", duration: 176437.0 / 44100, staging: staging, sourceFrames: 176437)
        let restored = try LibraryStore(root: store.root).snapshot.tracks[0]
        XCTAssertEqual(restored.sourceFrames, 176437)
        XCTAssertTrue(restored.stems.allSatisfy { $0.hasSuffix(".m4a") })
        for path in restored.stems { XCTAssertTrue(FileManager.default.fileExists(atPath: try store.resolve(path).path)) }
    }
    func testAacCancellationAndWriteFailurePreservePcm() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let pcm = root.appendingPathComponent("source.pcm")
        let original = Data(repeating: 0, count: 176437 * 4)
        try original.write(to: pcm)
        let cancelled = try JobCancellation()
        let output = root.appendingPathComponent("cancelled.m4a")
        XCTAssertThrowsError(try AudioFiles.encodeAac(pcm, to: output, token: cancelled) { _ in cancelled.cancel() })
        XCTAssertFalse(FileManager.default.fileExists(atPath: output.path))
        let token = try JobCancellation()
        XCTAssertThrowsError(try AudioFiles.encodeAac(pcm, to: root.appendingPathComponent("missing/out.m4a"), token: token))
        XCTAssertEqual(try Data(contentsOf: pcm), original)
    }
    func testNewSeparationStoresOnlyAacAndPreservesCompletedResumePcm() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let fixture = Bundle(for: Self.self).resourceURL!.appendingPathComponent("fixtures/input.wav")
        let token = try JobCancellation()
        let staging = root.appendingPathComponent("staging")
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        let result = try await Task.detached {
            try await SeparationWorker.run(source: .file(fixture), staging: staging, token: token,
                resumeRoot: root.appendingPathComponent("resume"), report: { _, _, _ in })
        }.value
        let names = try FileManager.default.contentsOfDirectory(atPath: staging.path).sorted()
        XCTAssertEqual(names, ["bass.m4a", "drums.m4a", "other.m4a", "performance.json", "vocals.m4a"])
        for index in 0..<4 { XCTAssertEqual(try AudioFiles.frames(result.2.appendingPathComponent("\(index).pcm")), result.1) }
        var totalBytes = 0
        var payloadBytes: UInt64 = 0
        for stem in ["vocals", "drums", "bass", "other"] {
            let storage = try aacStorage(staging.appendingPathComponent("\(stem).m4a"))
            XCTAssertGreaterThan(storage.bitRate, 0)
            XCTAssertLessThanOrEqual(storage.bitRate, 160000)
            XCTAssertLessThanOrEqual(storage.fileBytes - Int(storage.payloadBytes), 80 * 1024)
            totalBytes += storage.fileBytes; payloadBytes += storage.payloadBytes
        }
        XCTAssertLessThan(Double(payloadBytes), Double(result.1) / 44100 * 4 * 20000 + 16384)
        print("AAC_STEMS frames=\(result.1) fileBytes=\(totalBytes) payloadBytes=\(payloadBytes)")
    }
    func testJobFailureMessagesAndDownloadCancellationPolicy() throws {
        let token = try JobCancellation()
        XCTAssertFalse(token.keepsBackgroundDownload)
        token.cancel(keepDownload: true)
        XCTAssertTrue(token.keepsBackgroundDownload)
        XCTAssertThrowsError(try token.check())
        let lost = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)
        XCTAssertEqual(JobFailureMessage.text(YouTubeDownloadFailure(underlying: lost)), "인터넷 연결을 확인한 뒤 다시 시도해 주세요.")
        XCTAssertTrue(JobFailureMessage.diagnostic(YouTubeDownloadFailure(underlying: lost)).contains("-1005"))
        XCTAssertEqual(JobFailureMessage.text(HTTPDownloadFailure(status: 403)), "유튜브에서 다운로드를 제한했습니다.")
        XCTAssertLessThan(JobFailureMessage.text(AppFailure(String(repeating: "긴 오류", count: 1000))).count, 81)
    }
    func testResumeCacheIdentityAndSingleSongRetention() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let input = directory.appendingPathComponent("input.pcm")
        let model = directory.appendingPathComponent("model.json")
        try Data([1, 2, 3, 4]).write(to: input); try Data("model-a".utf8).write(to: model)
        let cache = SeparationResumeCache(root: directory.appendingPathComponent("cache"))
        let token = try JobCancellation()
        let first = try cache.prepare(decoded: input, modelMetadata: model, token: token)
        try Data("checkpoint".utf8).write(to: first.appendingPathComponent("progress"))
        XCTAssertEqual(try cache.prepare(decoded: input, modelMetadata: model, token: token), first)
        XCTAssertTrue(FileManager.default.fileExists(atPath: first.appendingPathComponent("progress").path))
        try Data([4, 3, 2, 1]).write(to: input)
        let second = try cache.prepare(decoded: input, modelMetadata: model, token: token)
        XCTAssertNotEqual(first, second)
        XCTAssertFalse(FileManager.default.fileExists(atPath: first.path))
        try Data("model-b".utf8).write(to: model)
        XCTAssertNotEqual(try cache.prepare(decoded: input, modelMetadata: model, token: token), second)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.root.path).count, 1)
    }
    func testRetryRecoversMissingYouTubeArtworkWithoutDownloadingAudio() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let cache = YouTubeSourceCache(root: root.appendingPathComponent("cache"))
        let first = root.appendingPathComponent("first"), retry = root.appendingPathComponent("retry")
        try FileManager.default.createDirectory(at: first, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: retry, withIntermediateDirectories: true)
        let audio = first.appendingPathComponent("audio.m4a"), bytes = Data(repeating: 7, count: 1024)
        try bytes.write(to: audio)
        try cache.store("jNQXAC9IVRw", title: "retry", audio: audio)
        let restored = try XCTUnwrap(cache.restore("jNQXAC9IVRw", to: retry))
        let token = try JobCancellation(), cover = Data("test-cover".utf8)
        try await YouTubeDownload.prepareArtwork("jNQXAC9IVRw", title: restored.1, audio: restored.0,
            directory: retry, cache: cache, token: token, progress: {_,_,_ in}, download: {url, directory, _ in
                XCTAssertEqual(url.absoluteString, "https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg")
                try cover.write(to: directory.appendingPathComponent("cover.jpg"))
            })
        XCTAssertEqual(try Data(contentsOf: restored.0), bytes)
        let again = root.appendingPathComponent("again")
        try FileManager.default.createDirectory(at: again, withIntermediateDirectories: true)
        let cached = try XCTUnwrap(cache.restore("jNQXAC9IVRw", to: again))
        XCTAssertEqual(try Data(contentsOf: again.appendingPathComponent("cover.jpg")), cover)
        try await YouTubeDownload.prepareArtwork("jNQXAC9IVRw", title: cached.1, audio: cached.0,
            directory: again, cache: cache, token: token, progress: {_,_,_ in}, download: {_,_,_ in
                XCTFail("An existing cover must be reused")
            })
    }
    func testSeparationDiagnosticsSurvivesAndBoundsHistory() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let diagnostics = SeparationDiagnostics(directory: directory)
        diagnostics.start()
        for i in 0..<40 { diagnostics.update(stage: "step-\(i)", detail: "test", progress: Double(i)/40) }
        diagnostics.memoryWarning()
        diagnostics.finish(outcome: "cancelled", detail: "memory warning")
        XCTAssertNil(diagnostics.writeError)
        let file = directory.appendingPathComponent("last-job.json")
        let saved = try Data(contentsOf: file)
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: saved) as? [String: Any])
        XCTAssertEqual(record["outcome"] as? String, "cancelled")
        XCTAssertEqual(record["memoryWarnings"] as? Int, 1)
        XCTAssertEqual((record["samples"] as? [[String: Any]])?.count, 32)
        let samples = try XCTUnwrap(record["samples"] as? [[String: Any]])
        XCTAssertEqual(samples.last?["progressFraction"] as? Double, 0.975)
        XCTAssertNotNil(samples.last?["secondsSinceProgress"])
        XCTAssertNotNil(samples.last?["stageElapsedSeconds"])
        let events = try XCTUnwrap(record["events"] as? [[String: Any]])
        XCTAssertEqual(events.first?["event"] as? String, "start")
        XCTAssertEqual(events.last?["event"] as? String, "finish")
        diagnostics.start()
        XCTAssertEqual(try Data(contentsOf: directory.appendingPathComponent("previous-job.json")), saved)
        let running = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        XCTAssertEqual(running["outcome"] as? String, "running", "A killed process leaves its last running sample intact")
        diagnostics.finish(outcome: "complete", detail: "done")
    }
    func testHostedWebScreenAndNativeBridge() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let root = try XCTUnwrap(scene.windows.first(where: { $0.isKeyWindow })?.rootViewController as? WebController)
        root.loadViewIfNeeded()
        let web = try XCTUnwrap(root.view.subviews.compactMap { $0 as? WKWebView }.first)
        var ready = false
        for _ in 0..<100 {
            if (try? await web.evaluateJavaScript("location.href === 'bandmixer://app/web/index.html' && document.readyState === 'complete' && typeof window.AndroidBridge?.getLibraryView === 'function'")) as? Bool == true { ready = true; break }
            try await Task.sleep(for: .milliseconds(100))
        }
        guard ready else { XCTFail("Bundled web screen and injected bridge must finish loading"); return }
        let bridgeType = try await web.evaluateJavaScript("typeof window.AndroidBridge.getLibraryView") as? String
        XCTAssertEqual(bridgeType, "function")
        _ = try await web.evaluateJavaScript("window.AndroidBridge.startYoutubeSeparation('invalid'); true;")
        var message = ""
        for _ in 0..<50 {
            message = (try? await web.evaluateJavaScript("document.getElementById('job-detail').textContent")) as? String ?? ""
            if message.contains("URL") { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTAssertTrue(message.contains("URL"), "JavaScript command must reach native validation and return through the callback")
        let thumbnailURL = try await web.evaluateJavaScript("""
            window.__bandmixerReceive('onLibraryViewUpdate', {tracks:[{id:'cover-test',title:'Cover',duration:1,stems:[],cover:'cover-test/cover.jpg',settings:{gains:[1,1,1,1],muted:[false,false,false,false],speed:1,looping:false}}],selectedId:'cover-test',coverPath:'bandmixer://app/library/cover-test/cover.jpg',masterVolume:1,job:{active:false}});
            document.querySelector('#tracks .track-thumb img').src;
            """) as? String
        XCTAssertEqual(thumbnailURL, "bandmixer://app/library/cover-test/cover.jpg")
        let coverCommand = try await web.evaluateJavaScript("typeof window.AndroidBridge.pickCover") as? String
        XCTAssertEqual(coverCommand, "function")
        (UIApplication.shared.delegate as? AppDelegate)?.model?.sendLibrary()
        try await Task.sleep(for: .milliseconds(200))
        let image: UIImage = try await withCheckedThrowingContinuation { continuation in
            web.takeSnapshot(with: nil) { image, error in
                if let image { continuation.resume(returning: image) }
                else { continuation.resume(throwing: error ?? AppFailure("화면을 캡처할 수 없습니다.")) }
            }
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = "BandMixer hosted web screen"; attachment.lifetime = .keepAlways; add(attachment)
    }
    func testYouTubeURLVariantsAndHostBoundary() throws {
        for url in ["https://www.youtube.com/watch?v=jNQXAC9IVRw", "https://youtu.be/jNQXAC9IVRw", "https://youtube.com/shorts/jNQXAC9IVRw"] {
            XCTAssertEqual(try YouTubeDownload.videoID(url), "jNQXAC9IVRw")
        }
        for url in ["https://youtube.com.attacker.test/watch?v=jNQXAC9IVRw", "file:///etc/passwd", "https://youtu.be/no"] {
            XCTAssertThrowsError(try YouTubeDownload.videoID(url))
        }
    }
    func testLibraryCommitRecoveryAndPathBoundary() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try LibraryStore(root: root)
        XCTAssertThrowsError(try store.resolve("../outside"))
        XCTAssertThrowsError(try store.master(.nan))
        try store.master(0.4)
        XCTAssertEqual(try LibraryStore(root: root).snapshot.masterVolume, 0.4)
        let interrupted = store.pending.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: interrupted, withIntermediateDirectories: true)
        let recovered = try LibraryStore(root: root)
        XCTAssertTrue(recovered.recoveredInterruptedJob)
        XCTAssertFalse(FileManager.default.fileExists(atPath: interrupted.path))
        let badID = UUID().uuidString
        XCTAssertThrowsError(try recovered.register(id: badID, title: "미완료", duration: 1, staging: recovered.pending))
        XCTAssertTrue(recovered.snapshot.tracks.isEmpty)
        // A failed atomic write must not publish its new in-memory snapshot.
        try FileManager.default.removeItem(at: root.appendingPathComponent("library.json"))
        try FileManager.default.createDirectory(at: root.appendingPathComponent("library.json"), withIntermediateDirectories: false)
        XCTAssertThrowsError(try recovered.master(0.8))
        XCTAssertEqual(recovered.snapshot.masterVolume, 0.4)
    }
    func testRealModelFlacAndAndroidReference() async throws {
        let fixtures = Bundle(for: Self.self).resourceURL!.appendingPathComponent("fixtures")
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let token = try JobCancellation()
        let model: URL
        do { model = try AudioFiles.verifyModel() }
        catch { throw AppFailure("Model verification: \(String(reflecting: error))") }
        try await Task.detached {
            var stage = "Input WAV decoding"
            do {
            let input = root.appendingPathComponent("source.pcm")
            let frames = try AudioFiles.decode(fixtures.appendingPathComponent("input.wav"), to: input, token: token)
            stage = "SCNet inference and FLAC encoding"
            let checkpoint = root.appendingPathComponent("resume")
            try AudioFiles.native { BandMixerSeparate(model.path, input.path, root.path, checkpoint.path, ProcessInfo.processInfo.physicalMemory, token.handle, nil, nil, $0, $1) }
            var prior: Data?
            for (index, name) in ["vocals", "drums", "bass", "other"].enumerated() {
                stage = "\(name) FLAC validation and Android reference comparison"
                let flac = root.appendingPathComponent("\(name).flac")
                try AudioFiles.validateFlac(flac, frames: frames)
                let decoded = root.appendingPathComponent("\(name).decoded.pcm")
                _ = try AudioFiles.decode(flac, to: decoded, token: token)
                let actual = try Data(contentsOf: decoded)
                XCTAssertEqual(actual, try Data(contentsOf: checkpoint.appendingPathComponent("\(index).pcm")))
                let reference = try Data(contentsOf: fixtures.appendingPathComponent("\(name).pcm"))
                XCTAssertEqual(actual.count, reference.count)
                var maximum = 0
                for i in stride(from: 0, to: min(actual.count, reference.count), by: 2) {
                    let a = actual.withUnsafeBytes { Int16(littleEndian: $0.loadUnaligned(fromByteOffset: i, as: Int16.self)) }
                    let b = reference.withUnsafeBytes { Int16(littleEndian: $0.loadUnaligned(fromByteOffset: i, as: Int16.self)) }
                    maximum = max(maximum, abs(Int(a) - Int(b)))
                }
                XCTAssertLessThanOrEqual(maximum, 3, "\(name) Android reference delta")
                if let prior { XCTAssertNotEqual(actual, prior, "parts must differ") }; prior = actual
            }
            token.cancel()
            XCTAssertThrowsError(try token.check())
            } catch { throw AppFailure("\(stage): \(String(reflecting: error))") }
        }.value
        // A downloaded cover must survive staging registration alongside all four validated FLAC stems.
        let cover = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 10)).image { context in
            UIColor.blue.setFill(); context.fill(CGRect(x: 0, y: 0, width: 20, height: 10))
        }
        try CoverArtwork.jpeg(data: XCTUnwrap(cover.pngData())).write(to: root.appendingPathComponent("cover.jpg"))
        let libraryRoot = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: libraryRoot) }
        let library = try LibraryStore(root: libraryRoot)
        let id = UUID().uuidString
        let frameCount = try AudioFiles.frames(root.appendingPathComponent("source.pcm"))
        try library.register(id: id, title: "커버 포함", duration: Double(frameCount) / 44100, staging: root)
        XCTAssertEqual(library.snapshot.tracks.first?.cover, "\(id)/cover.jpg")
        XCTAssertTrue(FileManager.default.fileExists(atPath: try library.resolve("\(id)/cover.jpg").path))
    }
    func testSettingsValidation() throws {
        var settings = TrackSettings(); settings.gains = [2, -1, 0.5, 1]; settings.speed = 9
        let clamped = try settings.validated()
        XCTAssertEqual(clamped.gains, [1, 0, 0.5, 1]); XCTAssertEqual(clamped.speed, 1.5)
        settings.gains = [1]; XCTAssertThrowsError(try settings.validated())
    }
    func testCoverDownsamplingAndInvalidImage() throws {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 2400, height: 1200), format: {
            let format = UIGraphicsImageRendererFormat(); format.scale = 1; return format
        }())
        let original = renderer.image { context in
            UIColor.red.setFill(); context.fill(CGRect(x: 0, y: 0, width: 2400, height: 1200))
        }
        let jpeg = try CoverArtwork.jpeg(data: XCTUnwrap(original.pngData()))
        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        XCTAssertEqual(CGImageSourceGetType(source) as String?, UTType.jpeg.identifier)
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(image.width, 1024); XCTAssertEqual(image.height, 512)
        XCTAssertTrue([CGImageAlphaInfo.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo))
        XCTAssertThrowsError(try CoverArtwork.jpeg(data: Data("invalid image".utf8)))
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        defer { try? FileManager.default.removeItem(at: file) }
        try original.pngData()!.write(to: file)
        XCTAssertEqual(try CoverArtwork.jpeg(file: file), jpeg)
    }
    func testCoverReplacementPersistenceAndFailedCommitPreservesOldImage() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let id = UUID().uuidString
        try FileManager.default.createDirectory(at: root.appendingPathComponent(id), withIntermediateDirectories: true)
        let snapshot = LibrarySnapshot(tracks: [LibraryTrack(id: id, title: "커버 검사",
            stems: ["vocals", "drums", "bass", "other"].map { "\(id)/\($0).flac" }, duration: 1)], selectedId: id)
        let json = root.appendingPathComponent("library.json")
        try JSONEncoder().encode(snapshot).write(to: json)
        let store = try LibraryStore(root: root)
        let photo = UIGraphicsImageRenderer(size: CGSize(width: 10, height: 10)).image { context in
            UIColor.green.setFill(); context.fill(CGRect(x: 0, y: 0, width: 10, height: 10))
        }
        let image = try CoverArtwork.jpeg(data: XCTUnwrap(photo.pngData()))
        try store.setCover(id, jpeg: image)
        let first = try XCTUnwrap(store.snapshot.tracks.first?.cover)
        XCTAssertEqual(try Data(contentsOf: store.resolve(first)), image)
        XCTAssertEqual(try LibraryStore(root: root).snapshot.tracks.first?.cover, first)
        try store.setCover(id, jpeg: image)
        let second = try XCTUnwrap(store.snapshot.tracks.first?.cover)
        XCTAssertNotEqual(first, second)
        XCTAssertFalse(FileManager.default.fileExists(atPath: try store.resolve(first).path))
        try FileManager.default.removeItem(at: json)
        try FileManager.default.createDirectory(at: json, withIntermediateDirectories: false)
        XCTAssertThrowsError(try store.setCover(id, jpeg: image))
        XCTAssertEqual(store.snapshot.tracks.first?.cover, second)
        XCTAssertEqual(try Data(contentsOf: store.resolve(second)), image)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent(id).path).count, 1)
        XCTAssertThrowsError(try store.setCover(UUID().uuidString, jpeg: image))
    }
    func testYouTubeNetworkSmokeWhenRequested() async throws {
        let fixture = Bundle(for: Self.self).resourceURL!.appendingPathComponent("fixtures/smoke.json")
        let options = try JSONSerialization.jsonObject(with: Data(contentsOf: fixture)) as? [String: Bool]
        try XCTSkipUnless(options?["enabled"] == true, "Live network test requires workflow youtube_smoke=true")
        executionTimeAllowance = 180
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let token = try JobCancellation()
        let store = try LibraryStore(root: directory.appendingPathComponent("library"))
        let id = UUID().uuidString
        let staging = store.pending.appendingPathComponent(id)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        let result = try await Task.detached {
            try await SeparationWorker.run(source: .youtube("https://www.youtube.com/watch?v=jNQXAC9IVRw"), staging: staging, token: token) { stage, detail, fraction in
                if stage != "downloading" || fraction == 0 { NSLog("YouTube integration %@: %@", stage, detail) }
            }
        }.value
        XCTAssertFalse(result.0.isEmpty)
        XCTAssertGreaterThan(result.1, 0)
        try store.register(id: id, title: result.0, duration: Double(result.1) / 44100, staging: staging)
        let track = try XCTUnwrap(store.snapshot.tracks.first)
        XCTAssertEqual(track.stems.count, 4)
        for stem in track.stems { try AudioFiles.validateFlac(store.resolve(stem), frames: result.1) }
    }
    func testCompletedYouTubeDownloadSurvivesFailedJobCleanupAndRestart() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try LibraryStore(root: root)
        let staging = library.pending.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        let audio = staging.appendingPathComponent("youtube.m4a")
        let bytes = Data(repeating: 7, count: 1024)
        try bytes.write(to: audio)
        let cache = YouTubeSourceCache(root: library.downloads)
        XCTAssertFalse(cache.contains("jNQXAC9IVRw"))
        try cache.store("jNQXAC9IVRw", title: "보존 검사", audio: audio, staging: staging)
        let restarted = try LibraryStore(root: root)
        XCTAssertFalse(FileManager.default.fileExists(atPath: staging.path))
        let retry = restarted.pending.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: retry, withIntermediateDirectories: true)
        let restored = try XCTUnwrap(YouTubeSourceCache(root: restarted.downloads).restore("jNQXAC9IVRw", to: retry))
        XCTAssertEqual(restored.1, "보존 검사")
        XCTAssertEqual(try Data(contentsOf: restored.0), bytes)
        XCTAssertTrue(restarted.snapshot.tracks.isEmpty, "An unfinished separation must not register a song")
        XCTAssertThrowsError(try cache.remove("../outside"))
        try Data().write(to: cache.root.appendingPathComponent("jNQXAC9IVRw/source.m4a"))
        XCTAssertFalse(cache.contains("jNQXAC9IVRw"), "Incomplete files must never be reused")
        try cache.remove("jNQXAC9IVRw")
        XCTAssertFalse(cache.contains("jNQXAC9IVRw"))
    }
}
