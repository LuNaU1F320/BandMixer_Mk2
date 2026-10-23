import Foundation
import UIKit

@MainActor
final class AppModel {
    let library: LibraryStore
    let jobs: SeparationJobs
    let player = StemPlayer()
    var emit: ((String, Data) -> Void)?
    private var loadedID: String?
    private var poll: Timer?
    private var wasJobActive = false

    init() throws {
        library = try LibraryStore(); jobs = SeparationJobs(library: library)
        jobs.onChange = { [weak self] in
            guard let self else { return }
            let finished = self.wasJobActive && !self.jobs.status.active
            self.wasJobActive = self.jobs.status.active
            self.sendJob()
            if finished && UIApplication.shared.applicationState == .active { self.pageReady() }
        }
        jobs.onRegistered = { [weak self] _ in
            guard let self else { return }
            self.sendLibrary()
        }
        jobs.onPreparingSeparation = { [weak self] in
            guard let self else { return }
            if BandMixerUsesMemoryProtection(ProcessInfo.processInfo.physicalMemory) {
                await self.player.prepareForSeparation()
                self.loadedID = nil
            } else { self.player.pause() }
            self.sendPlayback()
        }
        jobs.registerBackgroundTask()
        let poll = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.sendPlayback() }
        }
        RunLoop.main.add(poll, forMode: .common)
        self.poll = poll
    }
    func send<T: Encodable>(_ callback: String, _ payload: T) {
        guard UIApplication.shared.applicationState != .background else { return }
        do { emit?(callback, try JSONEncoder().encode(payload)) }
        catch { NSLog("BandMixer 상태 직렬화 실패: %@", error.localizedDescription) }
    }
    func sendLibrary() {
        let snapshot = library.snapshot
        let cover = snapshot.tracks.first(where: { $0.id == snapshot.selectedId })?.cover
        let path = cover.flatMap { URL(string: "bandmixer://app/library/")?.appendingPathComponent($0).absoluteString }
        send("onLibraryViewUpdate", LibraryView(tracks: snapshot.tracks, selectedId: snapshot.selectedId,
            coverPath: path, masterVolume: snapshot.masterVolume, job: jobs.status, root: library.root.path))
        sendPlayback()
    }
    func sendPlayback() { send("onPlaybackStateChange", player.snapshot()) }
    func sendJob() { send("onJobProgress", jobs.status) }
    func showError(_ error: Error) {
        var value = jobs.status; value.stage = "error"; value.detail = error.localizedDescription
        send("onJobProgress", value)
    }
    func pageReady() {
        sendLibrary()
        if BandMixerUsesMemoryProtection(ProcessInfo.processInfo.physicalMemory),
           jobs.status.active || ["cancelled", "error"].contains(jobs.status.stage) { return }
        if let id = library.snapshot.selectedId, loadedID != id { Task { @MainActor in await load(id) } }
    }
    private func load(_ id: String) async {
        do {
            guard !jobs.status.active || !BandMixerUsesMemoryProtection(ProcessInfo.processInfo.physicalMemory) else {
                throw AppFailure("음원 분리가 끝난 뒤 곡을 불러와 주세요.")
            }
            guard let track = library.snapshot.tracks.first(where: { $0.id == id }) else { throw AppFailure("곡을 찾을 수 없습니다.") }
            try library.select(id); loadedID = id
            let files = try track.stems.map { try library.resolve($0) }
            sendLibrary()
            await player.load(files, settings: try track.settings.validated(), master: library.snapshot.masterVolume, sourceFrames: track.sourceFrames)
            if loadedID == id, let current = library.snapshot.tracks.first(where: { $0.id == id }) {
                player.apply(try current.settings.validated(), master: library.snapshot.masterVolume)
            }
            sendPlayback()
        } catch { showError(error) }
    }
    func start(_ source: SeparationSource) {
        do { player.pause(); try jobs.start(source) }
        catch { showError(error) }
    }
    func command(_ name: String, args: [Any], pick: () -> Void, pickCover: (String) -> Void) {
        func string(_ i: Int) throws -> String {
            guard args.indices.contains(i), let value = args[i] as? String else { throw AppFailure("명령 인자가 올바르지 않습니다.") }; return value
        }
        func number(_ i: Int) throws -> Double {
            guard args.indices.contains(i), let value = args[i] as? NSNumber, value.doubleValue.isFinite else { throw AppFailure("숫자 인자가 올바르지 않습니다.") }; return value.doubleValue
        }
        func boolean(_ i: Int) throws -> Bool {
            guard args.indices.contains(i), let value = args[i] as? Bool else { throw AppFailure("명령 인자가 올바르지 않습니다.") }; return value
        }
        do {
            switch name {
            case "ready": pageReady()
            case "pickAndSeparateAudio": if !jobs.status.active { pick() }
            case "pickCover":
                let id = try string(0)
                guard library.snapshot.tracks.contains(where: { $0.id == id }) else { throw AppFailure("곡을 선택해 주세요.") }
                pickCover(id)
            case "startYoutubeSeparation":
                let wasActive = jobs.status.active
                try jobs.enqueueYouTube(string(0))
                if !wasActive && jobs.status.active { player.pause() }
            case "removeQueuedYouTube":
                let id = try string(0)
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    do { try await self.jobs.removeQueuedYouTube(id) } catch { self.showError(error) }
                }
            case "retryQueuedYouTube":
                try jobs.retryQueuedYouTube(string(0))
                if jobs.status.active { player.pause() }
            case "resumeYouTubeQueue":
                try jobs.resumeYouTubeQueue()
                if jobs.status.active { player.pause() }
            case "cancelSeparation": jobs.cancel()
            case "selectTrack":
                let id = try string(0); Task { @MainActor in await load(id) }
            case "play":
                guard !jobs.status.active || !BandMixerUsesMemoryProtection(ProcessInfo.processInfo.physicalMemory) else {
                    throw AppFailure("음원 분리가 끝난 뒤 재생해 주세요.")
                }
                if loadedID == nil, let id = library.snapshot.selectedId {
                    Task { @MainActor [weak self] in
                        guard let self else { return }
                        await self.load(id)
                        guard !self.jobs.status.active || !BandMixerUsesMemoryProtection(ProcessInfo.processInfo.physicalMemory) else { return }
                        do { try self.player.play() } catch { self.showError(error) }
                    }
                } else { try player.play() }
            case "pause": player.pause()
            case "seek": try player.seek(number(0))
            case "setLoopRange":
                if try string(0) == loadedID { try player.setRange(start: number(1), end: number(2), enabled: boolean(3)) }
            case "previewStemGain":
                if try string(0) == loadedID {
                    let index = try number(1); guard index >= 0, index < 4, index.rounded() == index else { throw AppFailure("파트 번호가 올바르지 않습니다.") }
                    player.gain(index: Int(index), value: Float(try number(2)), muted: try boolean(3))
                }
            case "setSettings":
                let id = try string(0), json = try string(1)
                let settings = try JSONDecoder().decode(TrackSettings.self, from: Data(json.utf8)).validated()
                try library.edit(id) { $0.settings = settings }
                if id == loadedID { player.apply(settings, master: library.snapshot.masterVolume) }
            case "setMasterVolume":
                try library.master(Float(number(0))); player.master(library.snapshot.masterVolume)
            case "renameTrack":
                let id = try string(0), title = try string(1).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !title.isEmpty else { throw AppFailure("곡 제목을 입력해 주세요.") }
                try library.edit(id) { $0.title = title }; sendLibrary()
            case "updateFourthLabel":
                let id = try string(0), label = try string(1)
                try library.edit(id) { $0.fourthLabel = label }; sendLibrary()
            case "deleteTrack":
                guard !jobs.status.active else { throw AppFailure("분리 작업을 먼저 종료해 주세요.") }
                let id = try string(0)
                if id == loadedID { player.stop(); loadedID = nil }
                try library.delete(id); sendLibrary()
                if loadedID == nil, let next = library.snapshot.selectedId { Task { @MainActor in await load(next) } }
            case "convertTrackToFlac": throw AppFailure("iOS에서 새로 분리한 곡은 AAC로 저장됩니다.")
            default: throw AppFailure("지원하지 않는 명령입니다.")
            }
            sendPlayback()
        } catch { showError(error) }
    }
}
