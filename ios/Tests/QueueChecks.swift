import Foundation

@main struct QueueChecks {
    static func main() throws {
        var queue = YouTubeSeparationQueue()
        queue.append([("first", "첫 곡"), ("second", "둘째 곡"), ("third", "셋째 곡")])
        let first = queue.takeNext()!
        precondition(first.url == "first" && queue.takeNext() == nil, "only one worker may own an item")
        queue.remove(first.id)
        precondition(queue.items.count == 3, "running item cannot be removed")
        queue.append([("fourth", "추가 곡")])
        precondition(queue.items.count == 4 && queue.waitingCount == 3)
        queue.finish(first.id, state: .complete, title: "완료 제목", detail: "saved")
        queue.finish(first.id, state: .failed, detail: "late callback")
        precondition(queue.items[0].state == .complete && queue.items[0].title == "완료 제목")
        let second = queue.takeNext()!
        precondition(second.url == "second")
        queue.finish(second.id, state: .failed, detail: "download failed")
        let third = queue.takeNext()!
        precondition(third.url == "third", "failure advances in FIFO order")
        queue.pause(); queue.finish(third.id, state: .cancelled, detail: "system stop")
        precondition(queue.waitingCount == 1 && queue.takeNext() == nil, "stop preserves waiting links")
        queue.resume(); let fourth = queue.takeNext()!
        precondition(fourth.url == "fourth")
        queue.finish(fourth.id, state: .complete, detail: "saved")
        precondition(queue.finishedCount == 4 && queue.hasFailures && queue.takeNext() == nil)
        let encoded = try JSONEncoder().encode(YouTubeQueueSnapshot(items: queue.items, paused: queue.paused))
        let restored = try JSONDecoder().decode(YouTubeQueueSnapshot.self, from: encoded)
        precondition(restored.items.count == 4 && restored.items[1].detail == "download failed")
        var recovered = YouTubeSeparationQueue()
        recovered.restore(restored, completedIDs: [])
        precondition(recovered.items.count == 2 && recovered.paused, "completed items stay hidden after restart")
        precondition(recovered.retry(second.id) && !recovered.retry(second.id), "retry is idempotent")
        recovered.resume(); precondition(recovered.takeNext()?.id == second.id, "retry retains the original link and ID")
        recovered.remove(second.id)
        precondition(recovered.items.contains(where: { $0.id == second.id }), "running retry cannot be removed")
        recovered.remove(third.id)
        precondition(recovered.items.count == 1, "dismiss interrupted item")
        recovered.restore(YouTubeQueueSnapshot(items: [first, second], paused: false), completedIDs: [first.id])
        precondition(recovered.items.count == 1 && recovered.items[0].state == .cancelled && recovered.paused,
                     "running work restores as retryable; registered track must not run again")
        queue.append([("new", "새 작업"), ("remove", "제거")])
        precondition(queue.items.count == 4 && !queue.paused, "new batch retains failed links for retry")
        let removed = queue.items.last!.id; queue.remove(removed)
        precondition(queue.waitingCount == 1 && queue.items.last!.url == "new")
        print("PASS Swift YouTube queue FIFO / exclusive worker / append / failure / cancel / resume / remove / stale completion / snapshot")
    }
}
