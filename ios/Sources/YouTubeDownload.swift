import Foundation
import YouTubeKit

enum YouTubeDownload {
    private struct ResolvedAudio {
        let url: URL
        let title: String
        let thumbnail: URL?
    }
    private static func resolveAudio(_ id: String, token: JobCancellation) async throws -> ResolvedAudio {
        // Release extraction pages and stream lists before the transfer and PCM work start.
        let video = YouTube(videoID: id, methods: [.local])
        let streams = try await video.streams
        guard let stream = streams.filterAudioOnly().filter({ $0.fileExtension == .m4a }).highestAudioBitrateStream() else {
            throw AppFailure("iOS에서 읽을 수 있는 M4A 오디오 스트림이 없습니다.")
        }
        try token.check()
        let metadata = try? await video.metadata
        try token.check()
        return ResolvedAudio(url: stream.url, title: metadata?.title.isEmpty == false ? metadata!.title : "YouTube \(id)",
                             thumbnail: metadata?.thumbnail?.url)
    }
    static func videoID(_ text: String) throws -> String {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""), let host = url.host?.lowercased() else { throw AppFailure("유튜브 URL을 확인해 주세요.") }
        let parts = url.pathComponents.filter { $0 != "/" }
        let id: String?
        if host == "youtu.be" { id = parts.first }
        else if ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].contains(host) {
            if parts.first == "watch" { id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "v" })?.value }
            else if ["shorts", "embed", "live"].contains(parts.first ?? ""), parts.count == 2 { id = parts[1] }
            else { id = nil }
        } else { id = nil }
        guard let id, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { throw AppFailure("지원하는 유튜브 URL이 아닙니다.") }
        return id
    }
    static func download(_ text: String, directory: URL, token: JobCancellation, cache: YouTubeSourceCache? = nil,
                         downloads: BackgroundAudioDownloads? = nil,
                         progress: @escaping @Sendable (String, String, Double?) -> Void) async throws -> (URL, String) {
        let id = try videoID(text)
        let cache = cache ?? YouTubeSourceCache(root: directory.appendingPathComponent(".downloads"))
        try token.check()
        if let restored = try cache.restore(id, to: directory) {
            try token.check()
            try await prepareArtwork(id, title: restored.1, audio: restored.0, directory: directory, cache: cache, token: token, progress: progress)
            progress("importing", "이전에 다운로드한 음원으로 다시 분리합니다.", 0.05)
            return restored
        }
        let downloadsOwner = downloads ?? BackgroundAudioDownloads(cache: cache, identifier: (Bundle.main.bundleIdentifier ?? "app.bandmixer.mk2") + ".test-download." + UUID().uuidString)
        defer { if downloads == nil { downloadsOwner.finish() } }
        if let pending = await downloadsOwner.pending(id) {
            do {
                progress("downloading", "유튜브 음원 다운로드 중", nil)
                try await downloadsOwner.download(id: id, url: pending.0, title: pending.1, token: token, progress: progress)
                try token.check()
                if let restored = try cache.restore(id, to: directory) {
                    try await prepareArtwork(id, title: restored.1, audio: restored.0, directory: directory, cache: cache, token: token, progress: progress)
                    return restored
                }
            } catch { try token.check() } // Expired signed URLs fall through to fresh local extraction.
        }
        var lastError: Error = AppFailure("유튜브 다운로드에 실패했습니다.")
        for attempt in 1...3 {
            try token.check()
            var audioDownloaded = false
            do {
                progress("youtube", "유튜브 음원 확인 중", nil)
                // Explicit local-only: no remote fallback, proxy, or third-party extraction server.
                let resolved = try await resolveAudio(id, token: token)
                let title = resolved.title
                progress("downloading", "유튜브 음원을 다운로드합니다.", 0)
                try await downloadsOwner.download(id: id, url: resolved.url, title: title, token: token, progress: progress)
                audioDownloaded = true
                guard let restored = try cache.restore(id, to: directory) else { throw AppFailure("다운로드한 음원을 확인하지 못했습니다.") }
                let destination = restored.0
                try token.check()
                try await prepareArtwork(id, title: title, audio: destination, directory: directory, cache: cache, token: token,
                                         thumbnail: resolved.thumbnail, progress: progress)
                try token.check()
                return (destination, title)
            } catch {
                try token.check(); lastError = error
                if audioDownloaded { throw error }
                if let failure = error as? HTTPDownloadFailure, [401, 403, 404, 429].contains(failure.status) { throw error }
                if attempt < 3 { try await Task.sleep(for: .seconds(attempt)) }
            }
        }
        throw YouTubeDownloadFailure(underlying: lastError)
    }
    // Cached audio may have completed before the original artwork request ran.
    // Recover just the optional image; never extract/download the audio again for a cover.
    static func prepareArtwork(_ id: String, title: String, audio: URL, directory: URL, cache: YouTubeSourceCache,
                               token: JobCancellation, thumbnail: URL? = nil,
                               progress: @escaping @Sendable (String, String, Double?) -> Void,
                               download: @Sendable (URL, URL, JobCancellation) async throws -> Void = {
                                   try await CoverArtwork.download($0, directory: $1, token: $2)
                               }) async throws {
        try token.check()
        guard !FileManager.default.fileExists(atPath: directory.appendingPathComponent("cover.jpg").path) else { return }
        guard id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { throw AppFailure("유튜브 ID가 올바르지 않습니다.") }
        let url = thumbnail?.scheme?.lowercased() == "https" ? thumbnail! : URL(string: "https://i.ytimg.com/vi/\(id)/hqdefault.jpg")!
        progress("downloading", "유튜브 커버 이미지를 준비합니다.", 0.05)
        try await download(url, directory, token)
        try token.check()
        try cache.store(id, title: title, audio: audio, staging: directory)
    }

}
struct YouTubeDownloadFailure: LocalizedError {
    let underlying: Error
    var errorDescription: String? { "유튜브 다운로드 실패: \(underlying.localizedDescription)" }
}

struct HTTPDownloadFailure: LocalizedError {
    let status: Int
    var errorDescription: String? { "음원 전송 HTTP \(status). 접근 제한 또는 요청 제한을 확인해 주세요." }
}
