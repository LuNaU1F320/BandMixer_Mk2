package app.bandmixer.mk2.separation

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import app.bandmixer.mk2.R
import app.bandmixer.mk2.MainActivity
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.library.JobStatus
import app.bandmixer.mk2.library.TrackManager
import com.google.gson.Gson
import kotlinx.coroutines.*
import java.io.File
import java.util.UUID

class SeparationService : Service() {
    companion object {
        const val CHANNEL_ID = "bandmixer_separation_channel"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START_SEPARATION = "app.bandmixer.mk2.START_SEPARATION"
        const val ACTION_START_YOUTUBE = "app.bandmixer.mk2.START_YOUTUBE"
        const val ACTION_CONVERT_FLAC = "app.bandmixer.mk2.CONVERT_FLAC"
        const val EXTRA_SOURCE_PATH = "source_path"
        const val EXTRA_TRACK_TITLE = "track_title"
        const val EXTRA_YOUTUBE_URL = "youtube_url"
        const val EXTRA_TRACK_ID = "track_id"
    }
    private val serviceScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var job: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    @Volatile var status = JobStatus()
        private set
    @Volatile var onProgressUpdate: ((JobStatus) -> Unit)? = null
    @Volatile var onCompletion: ((String) -> Unit)? = null
    inner class LocalBinder : Binder() { fun getService() = this@SeparationService }
    private val binder = LocalBinder()
    override fun onBind(intent: Intent?): IBinder = binder
    override fun onCreate() {
        super.onCreate()
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW).apply { description = getString(R.string.channel_description) })
        wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BandMixer:Separation").apply { setReferenceCounted(false) }
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) { stopSelf(); return START_NOT_STICKY }
        if (job?.isActive == true) {
            onProgressUpdate?.invoke(status)
            return START_NOT_STICKY
        }
        val action = intent.action
        if (action !in listOf(ACTION_START_SEPARATION, ACTION_START_YOUTUBE, ACTION_CONVERT_FLAC)) {
            stopSelf(); return START_NOT_STICKY
        }
        val notification = notification("작업 준비 중", null)
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(NOTIFICATION_ID, notification)
        wakeLock?.acquire(60 * 60 * 1000L)
        publish(true, "starting", "작업을 준비하고 있습니다.", null)
        job = serviceScope.launch {
            val started = System.nanoTime()
            var downloadMs = 0L
            val store = TrackManager.get(applicationContext)
            var newDirectory: File? = null
            var temporarySource: File? = null
            var committed = false
            try {
                if (action == ACTION_CONVERT_FLAC) {
                    val id = requireNotNull(intent.getStringExtra(EXTRA_TRACK_ID))
                    LibraryFlacConversion.convert(applicationContext, id) { stage, detail, progress -> publish(true, stage, detail, progress) }
                    committed = true
                    publish(false, "complete", "FLAC 변환이 완료되었습니다.", 1f)
                    onCompletion?.invoke(id)
                } else {
                    val id = UUID.randomUUID().toString()
                    val directory = File(store.rootDir, id).apply { check(mkdirs()) }
                    newDirectory = directory
                    val source: File
                    val title: String
                    if (action == ACTION_START_YOUTUBE) {
                        val downloadStarted = System.nanoTime()
                        val result = YouTubeDownloader().download(requireNotNull(intent.getStringExtra(EXTRA_YOUTUBE_URL)), directory) { stage, detail, progress ->
                            publish(true, stage, detail, progress)
                        }
                        source = result.audioFile; title = result.title; temporarySource = source
                        downloadMs = (System.nanoTime() - downloadStarted) / 1_000_000
                    } else {
                        source = File(requireNotNull(intent.getStringExtra(EXTRA_SOURCE_PATH)))
                        require(source.canonicalFile.parentFile == cacheDir.canonicalFile && source.name.startsWith("audio_"))
                        temporarySource = source
                        title = intent.getStringExtra(EXTRA_TRACK_TITLE) ?: "알 수 없는 곡"
                    }
                    val result = OnDeviceSeparator(applicationContext).separate(source, directory) { stage, detail, progress ->
                        publish(true, stage, detail, progress)
                    }
                    ensureActive()
                    store.addTrack(title, result.frames.toDouble() / PcmMath.RATE, result.files, id)
                    committed = true
                    val totalMs = (System.nanoTime() - started) / 1_000_000
                    val timingReport = result.timingsMs + mapOf("downloadMs" to downloadMs, "totalMs" to totalMs)
                    runCatching {
                        File(directory, "performance.json").writeText(Gson().toJson(mapOf(
                            "appVersion" to "0.3.9.1-android", "device" to Build.MODEL,
                            "buildCode" to 12, "model" to "SCNet", "overlap" to 0.1,
                            "execution" to "CPU-4-threads", "timingsMs" to timingReport)))
                    }.onFailure { android.util.Log.w("SeparationService", "Could not save timings", it) }
                    val downloadDetail = if (downloadMs > 0) "다운로드 ${downloadMs / 1000}초 · " else ""
                    publish(false, "complete", "${downloadDetail}SCNet 분리 처리 ${result.timingsMs.getValue("separationTotalMs") / 1000}초 · 전체 ${totalMs / 1000}초", 1f)
                    onCompletion?.invoke(id)
                }
            } catch (e: CancellationException) {
                publish(false, "cancelled", "작업이 취소되었습니다. 기존 곡은 보존됩니다.", null)
                throw e
            } catch (e: Exception) {
                android.util.Log.e("SeparationService", "Audio job failed", e)
                publish(false, "error", e.message ?: "음원 처리에 실패했습니다.", null)
            } catch (e: OutOfMemoryError) {
                publish(false, "error", "분리 모델 실행에 필요한 메모리가 부족합니다. 다른 앱을 종료하고 다시 시도해 주세요.", null)
            } finally {
                temporarySource?.delete()
                if (!committed) newDirectory?.deleteRecursively()
                if (wakeLock?.isHeld == true) wakeLock?.release()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }
    private fun publish(active: Boolean, stage: String, detail: String, progress: Float?) {
        val next = JobStatus(active, stage, detail, progress)
        status = next
        if (active) {
            if (wakeLock?.isHeld == false) wakeLock?.acquire(60 * 60 * 1000L)
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(detail, progress))
        }
        onProgressUpdate?.invoke(next)
    }
    fun cancelSeparation() { job?.cancel() }
    private fun notification(detail: String, progress: Float?): Notification {
        val openApp = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pending = PendingIntent.getActivity(this, 0, openApp, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID).setContentTitle("BandMixer Mk2")
            .setContentText(detail).setSmallIcon(android.R.drawable.ic_media_play).setContentIntent(pending)
            .setProgress(100, ((progress ?: 0f).coerceIn(0f, 1f) * 100).toInt(), progress == null).setOngoing(true).build()
    }
    override fun onDestroy() {
        onProgressUpdate = null; onCompletion = null
        serviceScope.cancel()
        if (wakeLock?.isHeld == true) wakeLock?.release()
        super.onDestroy()
    }
}
