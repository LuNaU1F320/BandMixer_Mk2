import Foundation

// Completed downloads survive failed separation; successful library registration releases them.
struct YouTubeSourceCache: Sendable {
    let root: URL
    private struct Record: Codable { let videoID: String; let title: String; let bytes: Int }
    private func cacheDirectory(for videoID: String) throws -> URL {
        guard videoID.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { throw AppFailure("유튜브 ID가 올바르지 않습니다.") }
        let base = root.resolvingSymlinksInPath().standardizedFileURL
        let directory = root.appendingPathComponent(videoID, isDirectory: true)
        guard directory.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(base.path + "/") else {
            throw AppFailure("다운로드 캐시 경로가 올바르지 않습니다.")
        }
        return directory
    }
    func videoIDs() throws -> Set<String> {
        guard FileManager.default.fileExists(atPath: root.path) else { return [] }
        let items = try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isSymbolicLinkKey])
        var ids = Set<String>()
        for item in items {
            guard item.lastPathComponent.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil,
                  try item.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else { continue }
            ids.insert(item.lastPathComponent)
        }
        return ids
    }
    func existingTransferDirectory(_ videoID: String) throws -> URL? {
        let directory = try cacheDirectory(for: videoID)
        return FileManager.default.fileExists(atPath: directory.appendingPathComponent("transfer.json").path) ? directory : nil
    }
    func contains(_ videoID: String) -> Bool {
        guard let directory = try? cacheDirectory(for: videoID),
              let data = try? Data(contentsOf: directory.appendingPathComponent("download.json")),
              let record = try? JSONDecoder().decode(Record.self, from: data), record.videoID == videoID, record.bytes > 0,
              let bytes = try? directory.appendingPathComponent("source.m4a").resourceValues(forKeys: [.fileSizeKey]).fileSize else { return false }
        return bytes == record.bytes
    }
    func restore(_ videoID: String, to staging: URL) throws -> (URL, String)? {
        guard contains(videoID) else { return nil }
        let directory = try cacheDirectory(for: videoID)
        let record = try JSONDecoder().decode(Record.self, from: Data(contentsOf: directory.appendingPathComponent("download.json")))
        let target = staging.appendingPathComponent("youtube.m4a")
        try FileManager.default.copyItem(at: directory.appendingPathComponent("source.m4a"), to: target)
        if FileManager.default.fileExists(atPath: directory.appendingPathComponent("cover.jpg").path) {
            try? FileManager.default.copyItem(at: directory.appendingPathComponent("cover.jpg"), to: staging.appendingPathComponent("cover.jpg"))
        }
        return (target, record.title)
    }
    func transferDirectory(_ videoID: String) throws -> URL {
        let directory = try cacheDirectory(for: videoID)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
        return directory
    }
    func store(_ videoID: String, title: String, audio: URL, staging: URL? = nil) throws {
        let directory = try cacheDirectory(for: videoID), fm = FileManager.default
        if !contains(videoID) {
            try fm.createDirectory(at: directory, withIntermediateDirectories: true)
            try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
            let temporary = directory.appendingPathComponent("source.pending")
            defer { try? fm.removeItem(at: temporary) }
            if fm.fileExists(atPath: temporary.path) { try fm.removeItem(at: temporary) }
            try fm.copyItem(at: audio, to: temporary)
            try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: temporary.path)
            let bytes = try temporary.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard bytes > 0 else { throw AppFailure("다운로드한 음원이 비어 있습니다.") }
            let destination = directory.appendingPathComponent("source.m4a")
            if fm.fileExists(atPath: destination.path) { try fm.removeItem(at: destination) }
            try fm.moveItem(at: temporary, to: destination)
            try JSONEncoder().encode(Record(videoID: videoID, title: title, bytes: bytes))
                .write(to: directory.appendingPathComponent("download.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        guard let staging else { return }
        let cover = staging.appendingPathComponent("cover.jpg")
        if fm.fileExists(atPath: cover.path) {
            let target = directory.appendingPathComponent("cover.jpg")
            if fm.fileExists(atPath: target.path) { try? fm.removeItem(at: target) }
            try? fm.copyItem(at: cover, to: target)
        }
    }
    func remove(_ videoID: String) throws {
        let directory = try cacheDirectory(for: videoID)
        if FileManager.default.fileExists(atPath: directory.path) { try FileManager.default.removeItem(at: directory) }
    }
}
