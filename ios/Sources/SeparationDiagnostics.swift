import Foundation
import UIKit

/// Two bounded files survive pending-output cleanup and an unexpected process exit.
@MainActor
final class SeparationDiagnostics {
    private struct Sample: Codable {
        var date: Date
        var event: String
        var stage: String
        var detail: String
        var footprintBytes: UInt64
        var applicationState: Int
        var thermalState: Int
        var progressFraction: Double?
        var secondsSinceProgress: Double
        var stageElapsedSeconds: Double
    }
    private struct Record: Codable {
        var version: String
        var started: Date
        var updated: Date
        var outcome: String
        var physicalMemoryBytes: UInt64
        var memoryProtection: Bool
        var observedPeakBytes: UInt64 = 0
        var memoryWarnings = 0
        var samples: [Sample] = []
        var events: [Sample] = []
    }
    private let directory: URL
    private var record: Record?
    private var stage = ""
    private var detail = ""
    private var timer: Timer?
    private var progressFraction: Double?
    private var lastProgressDate = Date()
    private var stageStarted = Date()
    private(set) var writeError: String?

    init(directory: URL? = nil) {
        self.directory = directory ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Diagnostics", isDirectory: true)
    }
    deinit { timer?.invalidate() }

    func start() {
        timer?.invalidate()
        let file = directory.appendingPathComponent("last-job.json")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
            if FileManager.default.fileExists(atPath: file.path) {
                try Data(contentsOf: file).write(to: directory.appendingPathComponent("previous-job.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
        } catch { writeError = error.localizedDescription }
        stage = "starting"; detail = ""; progressFraction = nil
        lastProgressDate = Date(); stageStarted = lastProgressDate
        record = Record(version: "\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") ?? "") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") ?? ""))",
                        started: Date(), updated: Date(), outcome: "running",
                        physicalMemoryBytes: ProcessInfo.processInfo.physicalMemory,
                        memoryProtection: BandMixerUsesMemoryProtection(ProcessInfo.processInfo.physicalMemory))
        sample(event: "start")
        let timer = Timer(timeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.sample(event: "sample") }
        }
        RunLoop.main.add(timer, forMode: .common); self.timer = timer
    }
    func update(stage: String, detail: String, progress: Double? = nil) {
        let changed = self.stage != stage
        let detailChanged = self.detail != detail
        if let progress, progress.isFinite, progress > (progressFraction ?? -1) {
            progressFraction = min(1, max(0, progress)); lastProgressDate = Date()
        }
        if changed { stageStarted = Date() }
        self.stage = stage; self.detail = detail
        if changed || detailChanged { sample(event: "stage") }
    }
    func note(_ event: String) { sample(event: event) }
    func memoryWarning() {
        guard record != nil else { return }
        record?.memoryWarnings += 1
        sample(event: "memory-warning")
    }
    func finish(outcome: String, detail: String) {
        timer?.invalidate(); timer = nil
        self.detail = detail; record?.outcome = outcome
        sample(event: "finish")
        record = nil
    }
    private func sample(event: String) {
        guard var record else { return }
        let footprint = BandMixerMemoryFootprint()
        record.updated = Date(); record.observedPeakBytes = max(record.observedPeakBytes, footprint)
        let sample = Sample(date: record.updated, event: event, stage: stage, detail: detail,
            footprintBytes: footprint, applicationState: UIApplication.shared.applicationState.rawValue,
            thermalState: ProcessInfo.processInfo.thermalState.rawValue, progressFraction: progressFraction,
            secondsSinceProgress: max(0, record.updated.timeIntervalSince(lastProgressDate)),
            stageElapsedSeconds: max(0, record.updated.timeIntervalSince(stageStarted)))
        record.samples.append(sample)
        // Keep lifecycle evidence even when regular samples replace the start of a long job.
        if event != "sample" && event != "stage" {
            record.events.append(sample)
            if record.events.count > 16 { record.events.removeFirst(record.events.count - 16) }
        }
        if record.samples.count > 32 { record.samples.removeFirst(record.samples.count - 32) }
        self.record = record
        do {
            let encoder = JSONEncoder(); encoder.dateEncodingStrategy = .iso8601
            try encoder.encode(record).write(to: directory.appendingPathComponent("last-job.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            writeError = nil
        } catch { writeError = error.localizedDescription }
    }
}
