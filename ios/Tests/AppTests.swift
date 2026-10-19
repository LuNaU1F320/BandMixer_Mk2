import XCTest
import UIKit
import WebKit
@testable import BandMixer

@MainActor
final class AppTests: XCTestCase {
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
            try AudioFiles.native { BandMixerSeparate(model.path, input.path, root.path, token.handle, nil, nil, $0, $1) }
            var prior: Data?
            for name in ["vocals", "drums", "bass", "other"] {
                stage = "\(name) FLAC validation and Android reference comparison"
                let flac = root.appendingPathComponent("\(name).flac")
                try AudioFiles.validateFlac(flac, frames: frames)
                let decoded = root.appendingPathComponent("\(name).decoded.pcm")
                _ = try AudioFiles.decode(flac, to: decoded, token: token)
                let actual = try Data(contentsOf: decoded)
                XCTAssertEqual(actual, try Data(contentsOf: root.appendingPathComponent("\(name).pcm")))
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
    }
    func testSettingsValidation() throws {
        var settings = TrackSettings(); settings.gains = [2, -1, 0.5, 1]; settings.speed = 9
        let clamped = try settings.validated()
        XCTAssertEqual(clamped.gains, [1, 0, 0.5, 1]); XCTAssertEqual(clamped.speed, 1.5)
        settings.gains = [1]; XCTAssertThrowsError(try settings.validated())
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
}
