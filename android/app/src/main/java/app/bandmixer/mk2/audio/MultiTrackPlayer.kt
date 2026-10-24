package app.bandmixer.mk2.audio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import app.bandmixer.mk2.library.Settings
import app.bandmixer.mk2.library.AacAlignment
import kotlinx.coroutines.*
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class MultiTrackPlayer(context: Context) {
    private val cacheRoot = context.applicationContext.cacheDir
    private val dispatcher = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(dispatcher + SupervisorJob())
    private val generation = AtomicLong()
    private var preparing: Job? = null
    private var playbackJob: Job? = null
    private var loopRange: PlaybackLoopRange? = null
    private var audio: AudioTrack? = null
    private var cache: File? = null
    private var inputs = emptyList<RandomAccessFile>()
    private data class WrittenSpan(val outputStart: Long, val sourceStart: Long, val frames: Int)
    private val writtenSpans = ArrayDeque<WrittenSpan>()
    private var outputFrames = 0L
    @Volatile private var presentedFrame = 0L
    @Volatile var blockedForSeparation = false
    @Volatile private var frame = 0L
    @Volatile private var totalFrames = 0L
    @Volatile var ready = false
        private set
    @Volatile var error: String? = null
        private set
    @Volatile var isPlaying = false
        private set
    @Volatile var isLooping = false
    @Volatile var playbackSpeed = 1f
    @Volatile var masterVolume = 1f
    @Volatile var gains = floatArrayOf(1f, 1f, 1f, 1f)
    @Volatile var muted = booleanArrayOf(false, false, false, false)
    val isCountingIn = false
    var onStateChanged: ((Double, Double, Boolean) -> Unit)? = null
    var onTransportStateChanged: (() -> Unit)? = null

    private fun report() {
        val head = audio?.playbackHeadPosition?.toLong()?.and(0xffffffffL)
        if (head != null && writtenSpans.isNotEmpty()) {
            while (writtenSpans.size > 1 && writtenSpans.first().outputStart + writtenSpans.first().frames <= head) writtenSpans.removeFirst()
            val span = writtenSpans.first()
            presentedFrame = (span.sourceStart + (head - span.outputStart).coerceIn(0, span.frames.toLong())).coerceIn(0, totalFrames)
        }
        onStateChanged?.invoke(getPosition(), getDuration(), isPlaying)
        onTransportStateChanged?.invoke()
    }
    private fun command(block: suspend CoroutineScope.() -> Unit): Job = scope.launch {
        try { block() }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            error = e.message ?: "오디오 출력에 실패했습니다."
            ready = false; isPlaying = false
            report()
        }
    }
    private fun clear() {
        playbackJob?.cancel(); playbackJob = null
        isPlaying = false; ready = false
        audio?.pause(); audio?.flush(); audio?.release(); audio = null
        inputs.forEach { it.close() }; inputs = emptyList()
        cache?.deleteRecursively(); cache = null
        frame = 0; totalFrames = 0
        presentedFrame = 0; outputFrames = 0; writtenSpans.clear()
        loopRange = null
    }
    fun loadStems(files: List<File?>, alignments: List<AacAlignment>? = null) {
        if (blockedForSeparation) return
        val version = generation.incrementAndGet()
        ready = false; error = null
        preparing?.cancel()
        preparing = command {
            playbackJob?.cancelAndJoin()
            clear(); report()
            val directory = File(cacheRoot, "playback-${java.util.UUID.randomUUID()}").apply { check(mkdirs()) }
            try {
                require(files.size == 4 && files.all { it?.isFile == true }) { "분리된 파트 파일이 없습니다." }
                var frames = -1L
                val decoded = files.mapIndexed { i, file ->
                    val target = File(directory, "$i.pcm")
                    val count = AudioPcm.decode(file!!, target, alignments?.getOrNull(i))
                    require(frames < 0 || frames == count) { "파트별 음원 길이가 일치하지 않습니다." }
                    frames = count
                    target
                }
                ensureActive()
                if (version != generation.get()) return@command
                val minimum = AudioTrack.getMinBufferSize(PcmMath.RATE, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT)
                require(minimum > 0)
                audio = AudioTrack.Builder()
                    .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setAudioFormat(AudioFormat.Builder().setSampleRate(PcmMath.RATE).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setTransferMode(AudioTrack.MODE_STREAM).setBufferSizeInBytes(maxOf(minimum * 2, 8192)).build()
                check(audio!!.state == AudioTrack.STATE_INITIALIZED)
                inputs = decoded.map { RandomAccessFile(it, "r") }
                cache = directory; totalFrames = frames; ready = true
                applySpeed(); report()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                clear()
                if (version == generation.get()) { error = e.message ?: "음원을 준비하지 못했습니다."; report() }
            } finally {
                if (cache != directory) directory.deleteRecursively()
            }
        }
    }
    fun applySettings(settings: Settings, masterVol: Float) {
        gains = settings.gains.map { it.coerceIn(0f, 1f) }.toFloatArray(); muted = settings.muted.copyOf()
        masterVolume = masterVol; isLooping = settings.looping
        val speed = settings.speed.coerceIn(0.5f, 1.5f)
        if (playbackSpeed != speed) {
            playbackSpeed = speed
            command { applySpeed() }
        }
    }
    fun previewStemGain(index: Int, gain: Float, isMuted: Boolean) {
        if (index !in 0..3 || !gain.isFinite() || gain !in 0f..1f) return
        gains = gains.copyOf().also { it[index] = gain }
        muted = muted.copyOf().also { it[index] = isMuted }
    }
    private fun applySpeed() {
        audio?.let {
            it.playbackParams = PlaybackParams().setSpeed(playbackSpeed).setPitch(1f)
            if (!isPlaying) it.pause()
        }
    }
    fun setLoopRange(start: Double, end: Double, enabled: Boolean) {
        val version = generation.get()
        command {
            if (version != generation.get() || !ready) return@command
            loopRange = if (enabled) PlaybackLoopRange.fromSeconds(start, end, totalFrames) else null
            loopRange?.let { if (it.position(frame) != frame) seek(it.startFrame.toDouble() / PcmMath.RATE) }
        }
    }
    fun play() { command {
        if (!ready || isPlaying || blockedForSeparation) return@command
        if (frame >= totalFrames) frame = 0
        isPlaying = true
        val track = audio ?: return@command
        track.play()
        val version = generation.get()
        playbackJob = launch {
            val sourceBytes = ByteArray(2048 * 4)
            val source = ByteBuffer.wrap(sourceBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            val sums = FloatArray(4096)
            val mix = ShortArray(4096)
            var lastReport = 0L
            try {
                while (isActive && isPlaying && version == generation.get()) {
                    val region = loopRange
                    if (region != null) frame = region.position(frame)
                    else if (frame >= totalFrames) {
                        if (isLooping) frame = 0 else {
                            // Let the final queued frames reach the output before pausing.
                            delay((track.bufferSizeInFrames * 1000.0 / PcmMath.RATE / playbackSpeed).toLong() + 30)
                            break
                        }
                    }
                    val count = region?.chunkFrames(frame, 2048) ?: minOf(2048L, totalFrames - frame).toInt()
                    sums.fill(0f)
                    val currentGains = gains; val currentMuted = muted; val volume = masterVolume
                    inputs.forEachIndexed { i, file ->
                        if (!currentMuted[i]) {
                            file.seek(frame * 4); file.readFully(sourceBytes, 0, count * 4)
                            source.position(0)
                            val gain = currentGains[i] * volume
                            for (s in 0 until count * 2) sums[s] += source.get() * gain
                        }
                    }
                    for (s in 0 until count * 2) mix[s] = sums[s].toInt().coerceIn(-32768, 32767).toShort()
                    var written = 0
                    while (written < count * 2) {
                        ensureActive()
                        val n = track.write(mix, written, count * 2 - written, AudioTrack.WRITE_NON_BLOCKING)
                        check(n >= 0) { "오디오 출력 오류: $n" }
                        if (n > 0) {
                            writtenSpans.addLast(WrittenSpan(outputFrames, frame, n / 2))
                            outputFrames += n / 2
                        }
                        written += n
                        frame += n / 2
                        if (written < count * 2) delay(3)
                    }
                    if (System.nanoTime() - lastReport > 100_000_000L) { report(); lastReport = System.nanoTime() }
                    yield()
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message }
            finally {
                isPlaying = false
                track.pause()
                report()
            }
        }
    } }
    fun pause() { command { playbackJob?.cancelAndJoin(); playbackJob = null; isPlaying = false; report() } }
    fun stop() {
        generation.incrementAndGet(); ready = false; preparing?.cancel()
        command { playbackJob?.cancelAndJoin(); clear(); report() }
    }
    suspend fun stopAndJoin() {
        generation.incrementAndGet(); ready = false
        preparing?.cancelAndJoin()
        command { playbackJob?.cancelAndJoin(); clear(); report() }.join()
    }
    fun seek(seconds: Double) { command {
        if (!ready || !seconds.isFinite()) return@command
        val resume = isPlaying
        playbackJob?.cancelAndJoin(); playbackJob = null
        audio?.pause(); audio?.flush()
        frame = (seconds * PcmMath.RATE).toLong().coerceIn(0, totalFrames)
        presentedFrame = frame; outputFrames = 0; writtenSpans.clear()
        loopRange?.let { frame = it.position(frame) }
        report()
        if (resume) play()
    } }
    fun getPosition(): Double = presentedFrame.toDouble() / PcmMath.RATE
    fun getDuration(): Double = totalFrames.toDouble() / PcmMath.RATE
    fun release() {
        generation.incrementAndGet(); preparing?.cancel(); onStateChanged = null
        command {
            playbackJob?.cancelAndJoin(); clear()
            scope.cancel(); dispatcher.close()
        }
    }
}
