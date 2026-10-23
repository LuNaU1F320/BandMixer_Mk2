import Foundation

struct TrackSettings: Codable {
    var gains: [Float] = [1, 1, 1, 1]
    var muted = [false, false, false, false]
    var speed: Float = 1
    var looping = false
    var bpm: Float?

    func validated() throws -> Self {
        guard gains.count == 4, muted.count == 4, gains.allSatisfy({ $0.isFinite }), speed.isFinite else {
            throw AppFailure("재생 설정이 올바르지 않습니다.")
        }
        var copy = self
        copy.gains = gains.map { min(1, max(0, $0)) }
        copy.speed = min(1.5, max(0.5, speed))
        return copy
    }
}
struct LibraryTrack: Codable {
    var id: String
    var title: String
    var stems: [String]
    var fourthLabel = "other"
    var cover: String?
    var duration: Double
    var settings = TrackSettings()
    var sourceFrames: Int64?
}
struct LibrarySnapshot: Codable {
    var tracks: [LibraryTrack] = []
    var selectedId: String?
    var masterVolume: Float = 1
}
struct JobStatus: Codable {
    var active = false
    var stage = ""
    var detail = ""
    var progress: Double?
    var queue: YouTubeQueueSnapshot?
}
struct LibraryView: Encodable {
    var tracks: [LibraryTrack]
    var selectedId: String?
    var coverPath: String?
    var masterVolume: Float
    var job: JobStatus
    var root: String
}
struct PlaybackState: Encodable {
    var position: Double = 0
    var duration: Double = 0
    var speed: Float = 1
    var playing = false
    var looping = false
    var isCountingIn = false
    var error: String?
    var ready = false
}
struct AppFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

@MainActor
final class LibraryStore {
    let root: URL
    let pending: URL
    let downloads: URL
    private(set) var snapshot: LibrarySnapshot
    private let file: URL
    private(set) var recoveredInterruptedJob = false

    init(root: URL? = nil) throws {
        self.root = try root ?? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
            appropriateFor: nil, create: true).appendingPathComponent("BandMixer/library", isDirectory: true)
        pending = self.root.appendingPathComponent(".pending", isDirectory: true)
        downloads = self.root.appendingPathComponent(".downloads", isDirectory: true)
        file = self.root.appendingPathComponent("library.json")
        try FileManager.default.createDirectory(at: pending, withIntermediateDirectories: true)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: self.root.path)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: pending.path)
        if FileManager.default.fileExists(atPath: file.path) {
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path)
        }
        snapshot = FileManager.default.fileExists(atPath: file.path)
            ? try JSONDecoder().decode(LibrarySnapshot.self, from: Data(contentsOf: file)) : LibrarySnapshot()
        for track in snapshot.tracks {
            guard UUID(uuidString: track.id) != nil, track.stems.count == 4, track.duration.isFinite, track.duration > 0 else {
                throw AppFailure("라이브러리 기록이 올바르지 않습니다. 기존 파일을 보존합니다.")
            }
            _ = try track.settings.validated()
            if let frames = track.sourceFrames, frames <= 0 { throw AppFailure("원래 음원 길이가 올바르지 않습니다.") }
            for path in track.stems { _ = try resolve(path) }
            if let cover = track.cover { _ = try resolve(cover) }
        }
        let fm = FileManager.default
        for item in try fm.contentsOfDirectory(at: pending, includingPropertiesForKeys: nil) {
            try fm.removeItem(at: item); recoveredInterruptedJob = true
        }
        for item in try fm.contentsOfDirectory(at: self.root, includingPropertiesForKeys: nil) where UUID(uuidString: item.lastPathComponent) != nil {
            let marker = item.appendingPathComponent(".incomplete")
            if fm.fileExists(atPath: marker.path) {
                if snapshot.tracks.contains(where: { $0.id == item.lastPathComponent }) { try fm.removeItem(at: marker) }
                else { try fm.removeItem(at: item); recoveredInterruptedJob = true }
            }
        }
    }
    func resolve(_ relative: String) throws -> URL {
        let base = root.resolvingSymlinksInPath().standardizedFileURL
        let path = root.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
        guard !relative.hasPrefix("/"), path.path.hasPrefix(base.path + "/") else { throw AppFailure("잘못된 라이브러리 경로입니다.") }
        return path
    }
    private func commit(_ next: LibrarySnapshot) throws {
        try JSONEncoder().encode(next).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        snapshot = next
    }
    func select(_ id: String?) throws {
        guard id == nil || snapshot.tracks.contains(where: { $0.id == id }) else { throw AppFailure("곡을 찾을 수 없습니다.") }
        var next = snapshot; next.selectedId = id; try commit(next)
    }
    func edit(_ id: String, change: (inout LibraryTrack) throws -> Void) throws {
        var next = snapshot
        guard let i = next.tracks.firstIndex(where: { $0.id == id }) else { throw AppFailure("곡을 찾을 수 없습니다.") }
        try change(&next.tracks[i]); try commit(next)
    }
    func master(_ volume: Float) throws {
        guard volume.isFinite else { throw AppFailure("볼륨이 올바르지 않습니다.") }
        var next = snapshot; next.masterVolume = min(1, max(0, volume)); try commit(next)
    }
    func setCover(_ id: String, jpeg: Data) throws {
        guard snapshot.tracks.contains(where: { $0.id == id }) else { throw AppFailure("곡을 찾을 수 없습니다.") }
        let old = snapshot.tracks.first(where: { $0.id == id })?.cover
        // A new filename avoids stale WebView caches and preserves the old image if JSON commit fails.
        let relative = "\(id)/cover-\(UUID().uuidString).jpg"
        let destination = try resolve(relative)
        try jpeg.write(to: destination, options: .atomic)
        do { try edit(id) { $0.cover = relative } }
        catch { try? FileManager.default.removeItem(at: destination); throw error }
        if let old, old.hasPrefix(id + "/") { try? FileManager.default.removeItem(at: resolve(old)) }
    }
    func register(id: String, title: String, duration: Double, staging: URL, sourceFrames: Int64? = nil) throws {
        guard UUID(uuidString: id) != nil, !snapshot.tracks.contains(where: { $0.id == id }), duration > 0 else { throw AppFailure("곡 등록 정보가 올바르지 않습니다.") }
        let destination = try resolve(id)
        let names = ["vocals", "drums", "bass", "other"].map { "\($0).\(sourceFrames == nil ? "flac" : "m4a")" }
        let frames = sourceFrames ?? Int64((duration * 44100).rounded())
        guard frames > 0, abs(Double(frames) / 44100 - duration) < 1.0 / 44100 else { throw AppFailure("곡 길이 기록이 다릅니다.") }
        for name in names {
            if sourceFrames != nil { try AudioFiles.validateAac(staging.appendingPathComponent(name), frames: frames) }
            else { try AudioFiles.validateFlac(staging.appendingPathComponent(name), frames: frames) }
        }
        try FileManager.default.moveItem(at: staging, to: destination)
        do {
            var next = snapshot
            let cover = FileManager.default.fileExists(atPath: destination.appendingPathComponent("cover.jpg").path) ? "\(id)/cover.jpg" : nil
            next.tracks.append(LibraryTrack(id: id, title: title, stems: names.map { "\(id)/\($0)" }, cover: cover, duration: duration, sourceFrames: sourceFrames))
            next.selectedId = id
            try commit(next)
        } catch { try? FileManager.default.removeItem(at: destination); throw error }
        try? FileManager.default.removeItem(at: destination.appendingPathComponent(".incomplete"))
    }
    func delete(_ id: String) throws {
        guard UUID(uuidString: id) != nil else { throw AppFailure("잘못된 곡 ID입니다.") }
        var next = snapshot; next.tracks.removeAll { $0.id == id }
        if next.selectedId == id { next.selectedId = next.tracks.first?.id }
        try commit(next)
        let directory = try resolve(id)
        if FileManager.default.fileExists(atPath: directory.path) { try FileManager.default.removeItem(at: directory) }
    }
}
