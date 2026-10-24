package app.bandmixer.mk2.separation

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.*
import androidx.core.app.NotificationCompat
import app.bandmixer.mk2.MainActivity
import app.bandmixer.mk2.R
import app.bandmixer.mk2.audio.PlaybackService
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.library.*
import com.google.gson.Gson
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.util.UUID

/** Main-thread state owner; one IO worker owns all files until it has fully stopped. */
class SeparationService : Service() {
    companion object {
        private val execution = Mutex()
        private var processQueue: YouTubeSeparationQueue? = null
        const val CHANNEL_ID = "bandmixer_separation_channel"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START_SEPARATION = "app.bandmixer.mk2.START_SEPARATION"
        const val ACTION_START_YOUTUBE = "app.bandmixer.mk2.START_YOUTUBE"
        const val ACTION_CONVERT_FLAC = "app.bandmixer.mk2.CONVERT_FLAC"
        const val ACTION_RETRY = "app.bandmixer.mk2.RETRY_YOUTUBE"
        const val ACTION_RESUME = "app.bandmixer.mk2.RESUME_YOUTUBE"
        const val EXTRA_SOURCE_PATH = "source_path"
        const val EXTRA_TRACK_TITLE = "track_title"
        const val EXTRA_YOUTUBE_URL = "youtube_url"
        const val EXTRA_TRACK_ID = "track_id"
    }
    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    private var job: Job? = null
    private var activeId: String? = null
    private var userCancelled = false
    private var systemStopped = false
    private var destroyed = false
    private var wakeLock: PowerManager.WakeLock? = null
    private lateinit var queue: YouTubeSeparationQueue
    private lateinit var diagnostics: SeparationDiagnostics
    private lateinit var store: TrackManager
    private var lastProgress = 0L
    private val deferredCleanup = mutableListOf<YouTubeQueueItem>()
    @Volatile var status = JobStatus()
        private set
    @Volatile var onProgressUpdate: ((JobStatus) -> Unit)? = null
    @Volatile var onCompletion: ((String) -> Unit)? = null
    inner class LocalBinder : Binder() { fun getService() = this@SeparationService }
    override fun onBind(intent: Intent?): IBinder = LocalBinder()
    override fun onCreate() {
        super.onCreate()
        store = TrackManager.get(this)
        diagnostics = SeparationDiagnostics(this)
        queue = processQueue ?: YouTubeSeparationQueue(File(noBackupFilesDir, "youtube-queue.json")).also {
            runCatching { it.restore(store.getLibrary().tracks.map { track -> track.id }.toSet()) }
                .onFailure { error -> status = JobStatus(false, "error", "대기열 복구 실패: ${error.message}", null) }
            processQueue = it
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL_ID, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW).apply {
                description = getString(R.string.channel_description)
            })
        wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BandMixer:Separation").apply { setReferenceCounted(false) }
        // Only our staging directories can be orphaned; completed tracks are never scanned/deleted.
        val staging = File(noBackupFilesDir, "separation-pending")
        scope.launch { execution.withLock {
            withContext(Dispatchers.IO) {
                staging.listFiles()?.filter { it.name.matches(Regex("[a-f0-9-]{36}")) }?.forEach { it.deleteRecursively() }
            }
        } }
        status = status.copy(queue = queue.snapshot())
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) { stopSelf(startId); return START_NOT_STICKY }
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification("작업 준비 중", null), android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(NOTIFICATION_ID, notification("작업 준비 중", null))
        try {
            when (intent.action) {
                ACTION_START_YOUTUBE -> {
                    require(activeId == null || status.queue?.canAdd != false) { "현재 작업을 마친 뒤 추가하세요." }
                    val entries = intent.getStringExtra(EXTRA_YOUTUBE_URL).orEmpty().lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
                    queue.append(entries)
                    publish(status.active, status.stage, status.detail, status.progress, status.queue?.canAdd ?: true)
                    advanceQueue()
                }
                ACTION_RETRY -> {
                    require(activeId == null || status.queue?.canAdd != false) { "현재 작업을 마친 뒤 다시 시도하세요." }
                    queue.retry(intent.getStringExtra(EXTRA_TRACK_ID).orEmpty())
                    publish(status.active, status.stage, status.detail, status.progress, status.queue?.canAdd ?: true)
                    advanceQueue()
                }
                ACTION_RESUME -> { queue.resume(); advanceQueue() }
                ACTION_START_SEPARATION, ACTION_CONVERT_FLAC -> {
                    require(activeId == null && queue.snapshot().items.none { it.state == "waiting" }) { "대기열을 처리하거나 제거하세요." }
                    val id = UUID.randomUUID().toString()
                    startWork(id, intent.getStringExtra(EXTRA_SOURCE_PATH), intent.getStringExtra(EXTRA_TRACK_TITLE), null,
                        if (intent.action == ACTION_CONVERT_FLAC) requireNotNull(intent.getStringExtra(EXTRA_TRACK_ID)) else null)
                }
                else -> error("지원하지 않는 작업입니다.")
            }
        } catch (e: Exception) {
            if (activeId == null) publish(false, "error", e.message ?: "작업을 시작하지 못했습니다.", null)
            else onProgressUpdate?.invoke(status.copy(detail = e.message ?: "요청에 실패했습니다."))
        }
        if (activeId == null) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(startId) }
        return START_NOT_STICKY
    }
    private fun advanceQueue() {
        if (activeId != null || destroyed) return
        val next = queue.takeNext()
        if (next == null) { publish(false, "idle", "", null); return }
        startWork(next.id, null, next.title, next.url, null)
    }
    private fun startWork(id: String, sourcePath: String?, initialTitle: String?, url: String?, conversionId: String?) {
        activeId = id; userCancelled = false; systemStopped = false
        wakeLock?.acquire(60 * 60 * 1000L)
        runCatching { diagnostics.start() }
        publish(true, "starting", "작업을 준비하고 있습니다.", null, url != null)
        job = scope.launch { execution.withLock {
            val ticker = scope.launch {
                while (isActive) {
                    delay(5000)
                    runCatching { diagnostics.update(status.stage, status.progress) }
                }
            }
            val protection = SeparationDiagnostics.protectsMemory(applicationContext)
            val player = PlaybackService.player(applicationContext)
            var success = false
            var failure: String? = null
            var title = initialTitle ?: "알 수 없는 곡"
            var cancelled = false
            val directory = File(noBackupFilesDir, "separation-pending/$id")
            try {
                if (protection) {
                    PlaybackService.setSeparationProtection(true)
                    player.stopAndJoin(); PlaybackService.loadedId = null
                }
                withContext(Dispatchers.IO) {
                    if (conversionId != null) {
                        LibraryFlacConversion.convert(applicationContext, conversionId) { stage, detail, progress -> progress(id, stage, detail, progress) }
                    } else if (store.getTrack(id) == null) {
                        check(directory.isDirectory || directory.mkdirs())
                        val started = System.nanoTime()
                        val downloadStarted = System.nanoTime()
                        val source = if (url != null) {
                            val video = requireNotNull(YouTubeDownloader().extractVideoId(url))
                            val cache = File(noBackupFilesDir, "youtube-source/$video").apply { mkdirs() }
                            val downloaded = YouTubeDownloader().download(url, cache) { stage, detail, progress -> progress(id, stage, detail, progress) }
                            title = downloaded.title
                            File(cache, "cover.jpg").takeIf { it.isFile }?.copyTo(File(directory, "cover.jpg"), overwrite = true)
                            downloaded.audioFile
                        } else {
                            File(requireNotNull(sourcePath)).also {
                                require(it.canonicalFile.parentFile == cacheDir.canonicalFile && it.name.startsWith("audio_"))
                            }
                        }
                        val downloadMs = (System.nanoTime() - downloadStarted) / 1_000_000
                        val result = OnDeviceSeparator(applicationContext).separate(source, directory, id) { stage, detail, progress -> progress(id, stage, detail, progress) }
                        ensureActive()
                        File(directory, "performance.json").writeText(Gson().toJson(mapOf(
                            "appVersion" to "0.4.0-android", "buildCode" to 13, "device" to Build.MODEL,
                            "memoryProtection" to protection, "timingsMs" to result.timingsMs + mapOf("downloadMs" to downloadMs, "totalMs" to (System.nanoTime() - started) / 1_000_000))))
                        val finalDirectory = File(store.rootDir, id)
                        // Recover a pre-registration rename without ever deleting a registered track.
                        if (finalDirectory.exists()) { require(store.getTrack(id) == null); finalDirectory.deleteRecursively() }
                        check(directory.renameTo(finalDirectory)) { "분리 결과를 저장하지 못했습니다." }
                        try {
                            store.addTrack(title, result.frames.toDouble() / PcmMath.RATE,
                                PcmMath.STEMS.map { File(finalDirectory, "$it.m4a") }, id, result.frames, result.aac)
                        } catch (e: Exception) { finalDirectory.deleteRecursively(); throw e }
                    }
                }
                success = true
            } catch (e: CancellationException) {
                cancelled = true; failure = if (userCancelled) "작업을 취소했습니다." else "시스템 중단으로 작업을 멈췄습니다. 다시 시도할 수 있습니다."
            } catch (e: OutOfMemoryError) {
                systemStopped = true; failure = "메모리가 부족합니다. 다른 앱을 종료한 뒤 다시 시도하세요."
            } catch (e: Exception) {
                failure = e.message ?: "음원 처리에 실패했습니다."
            } finally {
                withContext(NonCancellable) {
                    ticker.cancelAndJoin()
                    publish(true, status.stage, "작업을 정리하고 있습니다.", status.progress, false)
                    runCatching {
                        if (cancelled || systemStopped) queue.pause()
                        if (url != null) queue.finish(id, if (success) "complete" else if (cancelled || systemStopped) "cancelled" else "failed", failure.orEmpty(), title)
                    }.onFailure { systemStopped = true; failure = "대기열 저장 실패: ${it.message}" }
                    val downloadToRemove = if (url != null && (success || userCancelled)) unusedDownload(url, id) else null
                    val removed = deferredCleanup.toList(); deferredCleanup.clear()
                    val removedDownloads = removed.mapNotNull { unusedDownload(it.url, it.id) }
                    runCatching { withContext(Dispatchers.IO) {
                        directory.deleteRecursively()
                        sourcePath?.let { path ->
                            val file = File(path)
                            if (file.canonicalFile.parentFile == cacheDir.canonicalFile && file.name.startsWith("audio_")) file.delete()
                        }
                        if (success || userCancelled) SeparationResumeCache(File(noBackupFilesDir, "separation-resume")).remove(id)
                        downloadToRemove?.deleteRecursively()
                        removed.forEach { SeparationResumeCache(File(noBackupFilesDir, "separation-resume")).remove(it.id) }
                        removedDownloads.forEach { it.deleteRecursively() }
                    } }.onFailure { systemStopped = true; failure = "임시 파일 정리 실패: ${it.message}" }
                    while (deferredCleanup.isNotEmpty()) {
                        val lateRemoved = deferredCleanup.toList(); deferredCleanup.clear()
                        val lateDownloads = lateRemoved.mapNotNull { unusedDownload(it.url, it.id) }
                        runCatching { withContext(Dispatchers.IO) {
                            lateRemoved.forEach { SeparationResumeCache(File(noBackupFilesDir, "separation-resume")).remove(it.id) }
                            lateDownloads.forEach { it.deleteRecursively() }
                        } }.onFailure { systemStopped = true; failure = "임시 파일 정리 실패: ${it.message}" }
                    }
                    if (protection) PlaybackService.setSeparationProtection(false)
                    activeId = null; job = null
                    runCatching { diagnostics.finish(if (success) "complete" else if (cancelled) "cancelled" else "failed", failure.orEmpty()) }
                    publish(false, if (success) "complete" else if (cancelled) "cancelled" else "error", failure.orEmpty(), if (success) 1f else null)
                    if (success && !destroyed) onCompletion?.invoke(conversionId ?: id)
                    if (!destroyed && !systemStopped && !queue.paused) runCatching { advanceQueue() }
                        .onFailure { publish(false, "error", "대기열 저장 실패: ${it.message}", null) }
                    if (activeId == null) {
                        if (wakeLock?.isHeld == true) wakeLock?.release()
                        stopForeground(STOP_FOREGROUND_REMOVE); stopSelf()
                    }
                }
            }
        } }
    }
    private fun unusedDownload(url: String, exceptId: String): File? {
        val video = YouTubeDownloader().extractVideoId(url) ?: return null
        val shared = queue.snapshot().items.any { it.id != exceptId && it.state != "complete" && YouTubeDownloader().extractVideoId(it.url) == video }
        return if (!shared) File(noBackupFilesDir, "youtube-source/$video") else null
    }
    private fun progress(id: String, stage: String, detail: String, value: Float?) {
        val now = SystemClock.elapsedRealtime()
        synchronized(this) {
            if (now - lastProgress < 500 && status.stage == stage) return
            lastProgress = now
        }
        scope.launch { if (activeId == id && !userCancelled && !systemStopped) publish(true, stage, detail, value, status.queue?.canAdd ?: false) }
    }
    private fun publish(active: Boolean, stage: String, detail: String, progress: Float?, canAdd: Boolean = true) {
        status = JobStatus(active, stage, detail, progress, queue.snapshot(canAdd))
        runCatching { diagnostics.update(stage, progress, detail = detail) }
        if (active && !destroyed) getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(detail, progress))
        if (!destroyed) onProgressUpdate?.invoke(status)
    }
    fun cancelSeparation() { scope.launch {
        if (activeId != null) {
            userCancelled = true; runCatching { queue.pause() }
            publish(true, status.stage, "작업을 중단하고 있습니다.", status.progress, false)
            job?.cancel()
        }
    } }
    fun removeQueuedYouTube(id: String) { scope.launch {
        val item = try { queue.remove(id) } catch (e: Exception) {
            publish(status.active, status.stage, "대기열 저장 실패: ${e.message}", status.progress); return@launch
        } ?: return@launch
        if (activeId != null) deferredCleanup += item else runCatching {
            SeparationResumeCache(File(noBackupFilesDir, "separation-resume")).remove(id)
            unusedDownload(item.url, id)?.deleteRecursively()
        }.onFailure { publish(status.active, "error", "임시 파일 정리 실패: ${it.message}", null) }
        publish(status.active, status.stage, status.detail, status.progress, status.queue?.canAdd ?: true)
    } }
    private fun notification(detail: String, progress: Float?): Notification {
        val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID).setContentTitle("BandMixer Mk2")
            .setContentText(detail).setSmallIcon(android.R.drawable.ic_media_play).setContentIntent(pending)
            .setProgress(100, ((progress ?: 0f).coerceIn(0f, 1f) * 100).toInt(), progress == null).setOngoing(true).build()
    }
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level == TRIM_MEMORY_RUNNING_CRITICAL || level == TRIM_MEMORY_COMPLETE) {
            runCatching { diagnostics.update(status.stage, status.progress, "memory-warning") }
            systemStopped = true; runCatching { queue.pause() }; job?.cancel()
        }
    }
    override fun onDestroy() {
        destroyed = true; systemStopped = true
        onProgressUpdate = null; onCompletion = null
        scope.cancel()
        if (wakeLock?.isHeld == true) wakeLock?.release()
        super.onDestroy()
    }
}
