package app.bandmixer.mk2.audio

import android.app.*
import android.content.*
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Binder
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import app.bandmixer.mk2.MainActivity
import app.bandmixer.mk2.library.TrackManager

/** Playback lifetime belongs to this started/bound service, never to a WebView. */
class PlaybackService : Service() {
    companion object {
        private var shared: MultiTrackPlayer? = null
        private var separationProtectionActive = false
        @Volatile var loadedId: String? = null
        @Synchronized fun player(context: Context): MultiTrackPlayer = shared ?: MultiTrackPlayer(context.applicationContext).also {
            it.blockedForSeparation = separationProtectionActive; shared = it
        }
        @Synchronized fun setSeparationProtection(active: Boolean) {
            separationProtectionActive = active; shared?.blockedForSeparation = active
        }
        private const val CHANNEL = "bandmixer_playback"
        private const val NOTIFICATION = 1002
        const val ACTION_PLAY = "app.bandmixer.mk2.PLAY"
        const val ACTION_PAUSE = "app.bandmixer.mk2.PAUSE"
    }
    private lateinit var player: MultiTrackPlayer
    private lateinit var session: MediaSession
    private lateinit var focus: AudioFocusRequest
    private lateinit var audioManager: AudioManager
    private var foreground = false
    private var focused = false
    private var pendingPlay = false
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) { if (added.any { it.isSink } && player.isPlaying) player.pause() }
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) { if (removed.any { it.isSink }) player.pause() }
    }
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) { player.pause() }
    }
    override fun onCreate() {
        super.onCreate()
        player = player(this)
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "음악 재생", NotificationManager.IMPORTANCE_LOW))
        audioManager = getSystemService(AudioManager::class.java)
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setOnAudioFocusChangeListener { if (it != AudioManager.AUDIOFOCUS_GAIN) { pendingPlay = false; player.pause() } }.build()
        session = MediaSession(this, "BandMixerPlayback")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() { androidx.core.content.ContextCompat.startForegroundService(this@PlaybackService, Intent(this@PlaybackService, PlaybackService::class.java).setAction(ACTION_PLAY)) }
            override fun onPause() { pendingPlay = false; player.pause() }
            override fun onSeekTo(pos: Long) { player.seek(pos / 1000.0) }
            override fun onStop() { player.stop() }
        })
        session.isActive = true
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, RECEIVER_NOT_EXPORTED) else registerReceiver(noisy, filter)
        audioManager.registerAudioDeviceCallback(devices, android.os.Handler(mainLooper))
        player.onTransportStateChanged = { android.os.Handler(mainLooper).post { if (!destroyed) update() } }
    }
    private var destroyed = false
    private fun playWithFocus() {
        if (!player.ready || player.blockedForSeparation) { update(); return }
        if (audioManager.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            focused = true; pendingPlay = true; player.play()
        } else { update() }
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Fulfil startForegroundService immediately, before asynchronous preparation/playback.
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION, notification(), android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        else startForeground(NOTIFICATION, notification())
        foreground = true
        if (intent?.action == ACTION_PAUSE) { pendingPlay = false; player.pause() } else playWithFocus()
        return START_NOT_STICKY
    }
    private fun update() {
        if (!player.ready || player.blockedForSeparation || player.error != null) pendingPlay = false
        if (player.isPlaying) {
            pendingPlay = false
            if (!foreground) {
                if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION, notification(), android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
                else startForeground(NOTIFICATION, notification())
                foreground = true
            }
        }
        session.setPlaybackState(PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP)
            .setState(if (player.isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                (player.getPosition() * 1000).toLong(), player.playbackSpeed).build())
        if (!player.isPlaying && !pendingPlay) {
            if (focused) { audioManager.abandonAudioFocusRequest(focus); focused = false }
            if (foreground) { stopForeground(STOP_FOREGROUND_REMOVE); foreground = false; stopSelf() }
        }
    }
    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val pause = PendingIntent.getService(this, 1, Intent(this, PlaybackService::class.java).setAction(ACTION_PAUSE), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(TrackManager.get(this).getSelectedTrack()?.title ?: "BandMixer Mk2")
            .setContentText("음악 재생").setContentIntent(open).setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "일시정지", pause).build()
    }
    override fun onBind(intent: Intent?): IBinder = Binder()
    override fun onDestroy() {
        destroyed = true
        player.onTransportStateChanged = null; player.release()
        synchronized(Companion) { shared = null; loadedId = null }
        audioManager.abandonAudioFocusRequest(focus); audioManager.unregisterAudioDeviceCallback(devices); session.release(); unregisterReceiver(noisy)
        super.onDestroy()
    }
}
