package app.bandmixer.mk2.audio

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import app.bandmixer.mk2.library.AacAlignment
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.math.abs

/** Sequential, bounded PCM -> AAC-LC. Calibrate the actual codec, never guess its priming. */
object AacEncoder {
    private val delays = mutableMapOf<String, Int>()
    suspend fun encode(pcm: File, target: File, progress: (Float) -> Unit = {}): AacAlignment {
        val codecName = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC).let { codec ->
            try { codec.name } finally { codec.release() }
        }
        val delay = synchronized(delays) { delays[codecName] } ?: calibrate(codecName, target.parentFile!!).also {
            synchronized(delays) { delays[codecName] = it }
        }
        val packets = encodeStream(pcm, target, codecName, progress)
        val frames = pcm.length() / 4
        val padding = packets * 1024L - delay - frames
        check(padding in 0..8192) { "AAC 출력 프레임 수가 올바르지 않습니다." }
        return AacAlignment(delay, padding.toInt(), frames)
    }
    private suspend fun calibrate(codecName: String, directory: File): Int {
        val id = UUID.randomUUID().toString()
        val pcm = File(directory, ".aac-probe-$id.pcm")
        val encoded = File(directory, ".aac-probe-$id.m4a")
        val decoded = File(directory, ".aac-probe-$id-decoded.pcm")
        try {
            // Known test impulses, separate from the user's audio, measure this encoder/decoder pair.
            val input = ByteBuffer.allocate(24576 * 4).order(ByteOrder.LITTLE_ENDIAN)
            for (frame in listOf(4096, 16384)) {
                input.putShort(frame * 4, 24000.toShort()); input.putShort(frame * 4 + 2, 24000.toShort())
            }
            pcm.writeBytes(input.array()); encodeStream(pcm, encoded, codecName) {}
            AudioPcm.decode(encoded, decoded)
            val samples = ByteBuffer.wrap(decoded.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            fun observedDelay(position: Int): Int {
                var peak = -1; var amplitude = 0
                for (frame in position until minOf(position + 8192, samples.limit() / 2)) {
                    val value = abs(samples.get(frame * 2).toInt())
                    if (value > amplitude) { amplitude = value; peak = frame }
                }
                check(amplitude > 1000 && peak >= position) { "AAC 인코더 시작 정렬을 확인하지 못했습니다." }
                return peak - position
            }
            val delay = observedDelay(4096)
            check(delay == observedDelay(16384)) { "AAC 인코더 시작 정렬이 일정하지 않습니다." }
            return delay
        } finally { pcm.delete(); encoded.delete(); decoded.delete() }
    }
    private suspend fun encodeStream(pcm: File, target: File, codecName: String, progress: (Float) -> Unit): Int {
        require(pcm.length() > 0 && pcm.length() % 4 == 0L)
        val frames = pcm.length() / 4
        val codec = MediaCodec.createByCodecName(codecName)
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        var success = false
        var packets = 0
        try {
            val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, PcmMath.RATE, 2)
            format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            format.setInteger(MediaFormat.KEY_BIT_RATE, 128000)
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE); codec.start()
            val writer = MediaMuxer(target.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = writer
            var track = -1
            var submitted = 0L
            var inputEnded = false
            var outputEnded = false
            var lastActivity = System.nanoTime()
            val info = MediaCodec.BufferInfo()
            pcm.inputStream().buffered(65536).use { source ->
                val bytes = ByteArray(16384)
                while (!outputEnded) {
                    currentCoroutineContext().ensureActive()
                    if (!inputEnded) {
                        val slot = codec.dequeueInputBuffer(10000)
                        if (slot >= 0) {
                            val buffer = codec.getInputBuffer(slot)!!; buffer.clear()
                            val requested = minOf(bytes.size, buffer.remaining(), ((frames - submitted) * 4).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()) / 4 * 4
                            val count = if (requested == 0) -1 else source.read(bytes, 0, requested)
                            if (count < 0) {
                                codec.queueInputBuffer(slot, 0, 0, submitted * 1_000_000 / PcmMath.RATE, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputEnded = true
                            } else {
                                require(count % 4 == 0); buffer.put(bytes, 0, count)
                                codec.queueInputBuffer(slot, 0, count, submitted * 1_000_000 / PcmMath.RATE, 0)
                                submitted += count / 4; progress(submitted.toFloat() / frames)
                            }
                            lastActivity = System.nanoTime()
                        }
                    }
                    val slot = codec.dequeueOutputBuffer(info, 10000)
                    if (slot == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        check(!muxerStarted)
                        val output = codec.outputFormat
                        // The library owns trimming. Keep decoder metadata clear to prevent double trimming.
                        // Framework keys existed before their public API-30 constants; unknown keys are ignored.
                        output.setInteger("encoder-delay", 0); output.setInteger("encoder-padding", 0)
                        track = writer.addTrack(output); writer.start(); muxerStarted = true
                        lastActivity = System.nanoTime()
                    } else if (slot >= 0) {
                        try {
                            if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                                check(muxerStarted); val buffer = codec.getOutputBuffer(slot)!!
                                buffer.position(info.offset); buffer.limit(info.offset + info.size)
                                writer.writeSampleData(track, buffer, info)
                                packets++
                            }
                            outputEnded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        } finally { codec.releaseOutputBuffer(slot, false) }
                        lastActivity = System.nanoTime()
                    }
                    check(System.nanoTime() - lastActivity < 30_000_000_000L) { "AAC 인코더 응답 시간이 초과되었습니다." }
                }
            }
            writer.stop(); muxerStarted = false
            success = true
            return packets
        } finally {
            runCatching { codec.stop() }; codec.release()
            if (muxerStarted) runCatching { muxer?.stop() }
            muxer?.release()
            if (!success) target.delete()
        }
    }
}
