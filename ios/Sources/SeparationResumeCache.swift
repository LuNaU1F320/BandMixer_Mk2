import CryptoKit
import Foundation

struct SeparationResumeCache: Sendable {
    let root: URL

    func prepare(decoded: URL, modelMetadata: URL, token: JobCancellation) throws -> URL {
        var hash = SHA256()
        hash.update(data: try Data(contentsOf: modelMetadata))
        let reader = try FileHandle(forReadingFrom: decoded); defer { try? reader.close() }
        while let data = try reader.read(upToCount: 65536), !data.isEmpty {
            try token.check(); hash.update(data: data)
        }
        let key = hash.finalize().map { String(format: "%02x", $0) }.joined()
        let directory = root.appendingPathComponent(key, isDirectory: true)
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
        return directory
    }
}
