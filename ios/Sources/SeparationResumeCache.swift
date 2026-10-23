import CryptoKit
import Foundation

struct SeparationResumeCache: Sendable {
    let root: URL
    private static let filesystemLock = NSLock()

    func prepare(decoded: URL, modelMetadata: URL, token: JobCancellation, jobID: String? = nil) throws -> URL {
        if let jobID, UUID(uuidString: jobID) == nil { throw AppFailure("작업 ID가 올바르지 않습니다.") }
        var hash = SHA256()
        hash.update(data: try Data(contentsOf: modelMetadata))
        let reader = try FileHandle(forReadingFrom: decoded); defer { try? reader.close() }
        while true {
            try token.check()
            let count = try autoreleasepool { () throws -> Int in
                let data = try reader.read(upToCount: 65536) ?? Data()
                hash.update(data: data); return data.count
            }
            if count == 0 { break }
        }
        let key = hash.finalize().map { String(format: "%02x", $0) }.joined()
        let directory = root.appendingPathComponent(key, isDirectory: true)
        return try Self.filesystemLock.withLock {
            try token.check()
            let fm = FileManager.default
            try fm.createDirectory(at: root, withIntermediateDirectories: true)
            try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: root.path)
            var cacheRoot = root
            var attributes = URLResourceValues(); attributes.isExcludedFromBackup = true
            try cacheRoot.setResourceValues(attributes)
            // Keep one interrupted song. Never inspect or clean completed library directories.
            for item in try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isSymbolicLinkKey]) {
                guard item.lastPathComponent != key,
                      item.lastPathComponent.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
                      try item.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else { continue }
                try fm.removeItem(at: item)
            }
            guard directory.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(root.resolvingSymlinksInPath().standardizedFileURL.path + "/") else {
                throw AppFailure("이어하기 저장 경로가 올바르지 않습니다.")
            }
            try fm.createDirectory(at: directory, withIntermediateDirectories: true)
            try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
            if let jobID {
                try Data(jobID.utf8).write(to: directory.appendingPathComponent("owner"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
            return directory
        }
    }
    func remove(jobID: String) throws {
        guard UUID(uuidString: jobID) != nil else { throw AppFailure("작업 ID가 올바르지 않습니다.") }
        try Self.filesystemLock.withLock {
            let fm = FileManager.default
            guard fm.fileExists(atPath: root.path) else { return }
            for item in try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isSymbolicLinkKey]) {
                guard item.lastPathComponent.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
                      try item.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true,
                      (try? String(contentsOf: item.appendingPathComponent("owner"), encoding: .utf8)) == jobID else { continue }
                try fm.removeItem(at: item)
            }
        }
    }
}
