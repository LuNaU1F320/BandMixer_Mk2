package app.bandmixer.mk2

import android.Manifest
import android.annotation.SuppressLint
import android.content.*
import android.content.pm.PackageManager
import android.net.Uri
import android.os.*
import android.provider.OpenableColumns
import android.webkit.*
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import app.bandmixer.mk2.audio.MultiTrackPlayer
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.databinding.ActivityMainBinding
import app.bandmixer.mk2.library.*
import app.bandmixer.mk2.separation.SeparationService
import com.google.gson.Gson
import kotlinx.coroutines.*
import java.io.File
import java.util.UUID

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var trackManager: TrackManager
    private lateinit var player: MultiTrackPlayer
    private val gson = Gson()
    private val activityScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    private var service: SeparationService? = null
    private var bound = false
    @Volatile private var currentJob = JobStatus()
    private var picking = false
    private var pageReady = false
    private var loadedId: String? = null

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            val connected = (binder as SeparationService.LocalBinder).getService()
            service = connected
            connected.onProgressUpdate = { status ->
                currentJob = status
                runOnUiThread { if (!isDestroyed) { sendJobUpdate(status) } }
            }
            connected.onCompletion = { id -> runOnUiThread {
                if (!isDestroyed) {
                    val selected = trackManager.getLibrary().selectedId
                    if (selected == id && (loadedId != id || !player.ready)) selectTrack(id)
                    else sendLibraryUpdate()
                }
            } }
            currentJob = connected.status
            // Completion may have occurred while this Activity was detached.
            val selected = trackManager.getLibrary().selectedId
            if (selected != null && selected != loadedId) selectTrack(selected) else sendLibraryUpdate()
        }
        override fun onServiceDisconnected(name: ComponentName?) { service = null }
    }
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val picker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri == null) { picking = false; return@registerForActivityResult }
        activityScope.launch {
            var cached: File? = null
            try {
                val imported = withContext(Dispatchers.IO) {
                    var displayName = "선택한 음원"
                    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                        if (cursor.moveToFirst()) displayName = cursor.getString(0) ?: displayName
                    }
                    val target = File(cacheDir, "audio_${UUID.randomUUID()}")
                    cached = target
                    val cancel = currentCoroutineContext()
                    requireNotNull(contentResolver.openInputStream(uri)) { "선택한 파일을 열 수 없습니다." }.use { input ->
                        target.outputStream().use { output ->
                            val bytes = ByteArray(65536)
                            while (true) { cancel.ensureActive(); val n = input.read(bytes); if (n < 0) break; output.write(bytes, 0, n) }
                        }
                    }
                    target to PcmMath.title(displayName)
                }
                if (currentJob.active) { cached?.delete(); showError("다른 작업이 진행 중입니다."); return@launch }
                startJob(Intent(this@MainActivity, SeparationService::class.java).apply {
                    action = SeparationService.ACTION_START_SEPARATION
                    putExtra(SeparationService.EXTRA_SOURCE_PATH, imported.first.absolutePath)
                    putExtra(SeparationService.EXTRA_TRACK_TITLE, imported.second)
                })
                cached = null
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { showError(e.message ?: "파일을 불러오지 못했습니다.") }
            finally { cached?.delete(); picking = false }
        }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater); setContentView(binding.root)
        trackManager = TrackManager.get(this)
        player = MultiTrackPlayer(this)
        player.onStateChanged = { _, _, _ -> runOnUiThread { if (!isDestroyed) sendPlayback() } }
        setupWebView()
        bound = bindService(Intent(this, SeparationService::class.java), connection, Context.BIND_AUTO_CREATE)
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            permissions.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        trackManager.getSelectedTrack()?.let { selectTrack(it.id) }
    }
    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val loader = androidx.webkit.WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", androidx.webkit.WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/local-library/", androidx.webkit.WebViewAssetLoader.InternalStoragePathHandler(this, trackManager.rootDir)).build()
        binding.webView.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false }
        binding.webView.webChromeClient = WebChromeClient()
        binding.webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? = request?.url?.let { loader.shouldInterceptRequest(it) }
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = request?.url?.host != "appassets.androidplatform.net"
            override fun onPageFinished(view: WebView?, url: String?) { pageReady = true; sendLibraryUpdate(); sendPlayback() }
        }
        binding.webView.addJavascriptInterface(AppBridge(), "AndroidBridge")
        binding.webView.loadUrl("https://appassets.androidplatform.net/assets/web/index.html")
    }
    private fun emit(callback: String, payload: Any) {
        if (pageReady && !isDestroyed) binding.webView.evaluateJavascript("window.$callback && window.$callback(${gson.toJson(payload)});", null)
    }
    private fun view(): ViewState {
        val lib = trackManager.getLibrary()
        return ViewState(lib.tracks, lib.selectedId, lib.tracks.find { it.id == lib.selectedId }?.cover?.let {
            "https://appassets.androidplatform.net/local-library/$it"
        }, lib.masterVolume, currentJob, trackManager.rootDir.absolutePath)
    }
    private fun playback() = PlaybackState(player.getPosition(), player.getDuration(), player.playbackSpeed,
        player.isPlaying, player.isLooping, false, player.error, player.ready)
    private fun sendPlayback() = emit("onPlaybackStateChange", playback())
    private fun sendLibraryUpdate() { emit("onLibraryViewUpdate", view()); sendPlayback() }
    private fun sendJobUpdate(status: JobStatus) = emit("onJobProgress", status)
    private fun showError(message: String) {
        currentJob = JobStatus(false, "error", message, null); sendJobUpdate(currentJob)
    }
    private fun selectTrack(id: String) {
        val track = trackManager.getTrack(id) ?: return
        trackManager.setSelectedId(id); loadedId = id
        player.loadStems(PcmMath.STEMS.map { trackManager.getStemFile(id, it) })
        player.applySettings(track.settings, trackManager.getLibrary().masterVolume)
        sendLibraryUpdate(); sendPlayback()
    }
    private fun startJob(intent: Intent) {
        if (currentJob.active) return
        currentJob = JobStatus(true, "starting", "작업을 준비하고 있습니다.", null)
        sendJobUpdate(currentJob)
        try { ContextCompat.startForegroundService(this, intent) }
        catch (e: Exception) { showError(e.message ?: "작업을 시작하지 못했습니다."); throw e }
    }
    private fun ui(action: () -> Unit) { runOnUiThread {
        if (!isDestroyed) try { action() } catch (e: Exception) { showError(e.message ?: "작업에 실패했습니다.") }
    } }
    inner class AppBridge {
        @JavascriptInterface fun getLibraryView(): String = gson.toJson(view())
        @JavascriptInterface fun selectTrack(id: String) { ui { this@MainActivity.selectTrack(id) } }
        @JavascriptInterface fun play() { ui { player.play() } }
        @JavascriptInterface fun pause() { ui { player.pause() } }
        @JavascriptInterface fun seek(seconds: Double) { ui { player.seek(seconds) } }
        @JavascriptInterface fun setLoopRange(id: String, start: Double, end: Double, enabled: Boolean) { ui {
            if (loadedId == id) player.setLoopRange(start, end, enabled)
        } }
        @JavascriptInterface fun pickAndSeparateAudio() { ui {
            if (!currentJob.active && !picking) { picking = true; picker.launch("audio/*") }
        } }
        @JavascriptInterface fun startYoutubeSeparation(url: String) { ui {
            startJob(Intent(this@MainActivity, SeparationService::class.java).apply {
                action = SeparationService.ACTION_START_YOUTUBE; putExtra(SeparationService.EXTRA_YOUTUBE_URL, url)
            })
        } }
        @JavascriptInterface fun convertTrackToFlac(id: String) { ui {
            startJob(Intent(this@MainActivity, SeparationService::class.java).apply {
                action = SeparationService.ACTION_CONVERT_FLAC; putExtra(SeparationService.EXTRA_TRACK_ID, id)
            })
        } }
        @JavascriptInterface fun cancelSeparation() { service?.cancelSeparation() }
        @JavascriptInterface fun previewStemGain(id: String, index: Int, gain: Float, muted: Boolean) { ui {
            if (loadedId == id) player.previewStemGain(index, gain, muted)
        } }
        @JavascriptInterface fun setSettings(id: String, json: String) { ui {
            val settings = gson.fromJson(json, Settings::class.java)
            if (trackManager.updateSettings(id, settings) && trackManager.getLibrary().selectedId == id) {
                player.applySettings(settings, trackManager.getLibrary().masterVolume)
            }
        } }
        @JavascriptInterface fun setMasterVolume(volume: Float) { ui {
            trackManager.setMasterVolume(volume); player.masterVolume = volume.coerceIn(0f, 1f)
        } }
        @JavascriptInterface fun renameTrack(id: String, title: String) { ui { trackManager.updateTitle(id, title); sendLibraryUpdate() } }
        @JavascriptInterface fun updateFourthLabel(id: String, label: String) { ui { trackManager.updateFourthLabel(id, label); sendLibraryUpdate() } }
        @JavascriptInterface fun deleteTrack(id: String) { ui {
            if (currentJob.active) return@ui
            val selected = trackManager.getLibrary().selectedId
            if (selected == id) { player.stop(); loadedId = null }
            if (trackManager.deleteTrack(id)) {
                if (selected == id) trackManager.getSelectedTrack()?.let { this@MainActivity.selectTrack(it.id) }
                sendLibraryUpdate(); sendPlayback()
            }
        } }
    }
    override fun onDestroy() {
        service?.onProgressUpdate = null; service?.onCompletion = null
        if (bound) unbindService(connection)
        activityScope.cancel(); player.release()
        binding.webView.removeJavascriptInterface("AndroidBridge"); binding.webView.destroy()
        super.onDestroy()
    }
}
