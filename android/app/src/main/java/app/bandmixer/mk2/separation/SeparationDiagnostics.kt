package app.bandmixer.mk2.separation

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import com.google.gson.Gson
import java.io.File

class SeparationDiagnostics(context: Context) {
    private val directory = File(context.filesDir, "Diagnostics").apply { mkdirs() }
    private val power = context.getSystemService(PowerManager::class.java)
    private val samples = ArrayDeque<Map<String, Any?>>()
    private val events = ArrayDeque<Map<String, Any?>>()
    private var started = 0L
    private var stageStarted = 0L
    private var changed = 0L
    private var stage = ""
    private var fraction = -1f
    private var lastSample = 0L
    private var peak = 0L
    private var running = false
    private var detail = ""
    @Synchronized fun start() {
        val last = File(directory, "last-job.json")
        if (last.isFile) last.copyTo(File(directory, "previous-job.json"), overwrite = true)
        samples.clear(); events.clear(); peak = 0
        started = android.os.SystemClock.elapsedRealtime(); stageStarted = started; changed = started
        fraction = -1f; stage = ""; running = true
        update("starting", null, "start")
    }
    @Synchronized fun update(next: String, progress: Float?, event: String? = null, detail: String? = null) {
        if (!running) return
        val now = android.os.SystemClock.elapsedRealtime()
        val stageChanged = stage != next
        if (detail != null) this.detail = detail
        if (stageChanged) { stage = next; stageStarted = now }
        if (progress != null && progress.isFinite() && progress > fraction) { fraction = progress; changed = now }
        if (event == null && !stageChanged && now - lastSample < 5000) return
        val bytes = Debug.getPss().toLong() * 1024
        peak = maxOf(peak, bytes); lastSample = now
        val process = ActivityManager.RunningAppProcessInfo(); ActivityManager.getMyMemoryState(process)
        val value = mapOf("timeMs" to now - started, "stage" to stage, "detail" to this.detail, "progress" to fraction,
            "pssBytes" to bytes, "stageElapsedMs" to now - stageStarted, "sinceProgressMs" to now - changed,
            "processImportance" to process.importance,
            "thermalStatus" to if (Build.VERSION.SDK_INT >= 29) power.currentThermalStatus else null,
            "event" to event)
        samples.addLast(value); while (samples.size > 32) samples.removeFirst()
        if (event != null) { events.addLast(value); while (events.size > 16) events.removeFirst() }
        val temp = File(directory, "last-job.json.tmp")
        temp.writeText(Gson().toJson(mapOf("appVersion" to "0.4.0-android", "observedPeakPssBytes" to peak,
            "samples" to samples.toList(), "events" to events.toList())))
        check(temp.renameTo(File(directory, "last-job.json")))
    }
    @Synchronized fun finish(outcome: String, detail: String = "") { update(stage, null, outcome, detail); running = false }
    companion object {
        fun protectsMemory(context: Context): Boolean {
            val manager = context.getSystemService(ActivityManager::class.java)
            val info = ActivityManager.MemoryInfo(); manager.getMemoryInfo(info)
            return manager.isLowRamDevice || info.totalMem <= 4L * 1024 * 1024 * 1024
        }
    }
}
