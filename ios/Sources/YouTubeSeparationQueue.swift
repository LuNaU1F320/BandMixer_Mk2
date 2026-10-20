import Foundation

enum YouTubeQueueState: String, Codable { case waiting, running, complete, failed, cancelled }
struct YouTubeQueueItem: Codable {
    let id: String
    let url: String
    var title: String
    var state: YouTubeQueueState = .waiting
    var detail = ""
}
struct YouTubeQueueSnapshot: Codable {
    var items: [YouTubeQueueItem]
    var paused: Bool
    var canAdd: Bool = true
}
// Only metadata waits here. Downloading and inference belong to one active worker.
struct YouTubeSeparationQueue {
    private(set) var items: [YouTubeQueueItem] = []
    private(set) var paused = false
    var waitingCount: Int { items.filter { $0.state == .waiting }.count }
    var finishedCount: Int { items.filter { [.complete, .failed, .cancelled].contains($0.state) }.count }
    var hasFailures: Bool { items.contains { $0.state == .failed || $0.state == .cancelled } }
    mutating func append(_ entries: [(url: String, title: String)]) {
        if waitingCount == 0 && !items.contains(where: { $0.state == .running }) {
            items.removeAll(); paused = false
        }
        items += entries.map { YouTubeQueueItem(id: UUID().uuidString, url: $0.url, title: $0.title) }
    }
    mutating func takeNext() -> YouTubeQueueItem? {
        guard !paused, !items.contains(where: { $0.state == .running }),
              let index = items.firstIndex(where: { $0.state == .waiting }) else { return nil }
        items[index].state = .running
        return items[index]
    }
    mutating func finish(_ id: String, state: YouTubeQueueState, title: String? = nil, detail: String) {
        guard [.complete, .failed, .cancelled].contains(state),
              let index = items.firstIndex(where: { $0.id == id && $0.state == .running }) else { return }
        items[index].state = state; items[index].detail = detail
        if let title { items[index].title = title }
    }
    mutating func remove(_ id: String) {
        items.removeAll { $0.id == id && $0.state == .waiting }
    }
    mutating func pause() { paused = true }
    mutating func resume() { paused = false }
}
