import Foundation

enum JobFailureMessage {
    static func diagnostic(_ error: Error) -> String {
        if let download = error as? YouTubeDownloadFailure { return diagnostic(download.underlying) }
        if let resumed = error as? ResumedAudioDownloadFailure { return diagnostic(resumed.underlying) }
        let native = error as NSError
        return "\(native.domain) (\(native.code)): \(error.localizedDescription)"
    }
    static func text(_ error: Error) -> String {
        if let download = error as? YouTubeDownloadFailure { return text(download.underlying) }
        if let resumed = error as? ResumedAudioDownloadFailure { return text(resumed.underlying) }
        let native = error as NSError
        if native.domain == NSURLErrorDomain {
            if native.code == NSURLErrorCancelled { return "다운로드가 중단됐습니다. 다시 시도해 주세요." }
            if [NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorTimedOut,
                NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed].contains(native.code) {
                return "인터넷 연결을 확인한 뒤 다시 시도해 주세요."
            }
            return "음원 전송을 완료하지 못했습니다."
        }
        if let http = error as? HTTPDownloadFailure {
            return [401, 403, 429].contains(http.status) ? "유튜브에서 다운로드를 제한했습니다." : "음원을 다운로드하지 못했습니다."
        }
        if let failure = error as? AppFailure, failure.message.count <= 65 { return failure.message }
        return "처리하지 못했습니다. 다시 시도해 주세요."
    }
}
