package app.bandmixer.mk2.audio

import android.media.AudioFormat
import android.annotation.SuppressLint
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import app.bandmixer.mk2.library.AacAlignment

/** All consumers use interleaved little-endian stereo PCM16 at 44100 Hz on disk. */
// 24/32-bit constants are only used to interpret bytes here, never passed to older platform APIs.
@SuppressLint("InlinedApi")
object AudioPcm {
    suspend fun decode(source: File, destination: File, alignment: AacAlignment? = null): Long {
        val cancel = currentCoroutineContext()
        destination.outputStream().buffered().use { output ->
            val sink = StereoSink { bytes, count -> output.write(bytes, 0, count) }
            if (FlacEncoder.supports(source)) {
                FlacEncoder.decode(source) { rate, channels, bits, bytes, count ->
                    val encoding = when (bits) {
                        8 -> AudioFormat.ENCODING_PCM_8BIT
                        16 -> AudioFormat.ENCODING_PCM_16BIT
                        else -> AudioFormat.ENCODING_PCM_24BIT_PACKED
                    }
                    sink.accept(ByteBuffer.wrap(bytes, 0, count).order(ByteOrder.LITTLE_ENDIAN), rate, channels, encoding)
                }
            } else if (!readWave(source, sink) { cancel.ensureActive() }) {
                val extractor = MediaExtractor()
                var codec: MediaCodec? = null
                try {
                    extractor.setDataSource(source.absolutePath)
                    val index = (0 until extractor.trackCount).firstOrNull {
                        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
                    } ?: error("오디오 트랙이 없습니다: ${source.name}")
                    extractor.selectTrack(index)
                    val inputFormat = extractor.getTrackFormat(index)
                    if (alignment != null) {
                        inputFormat.setInteger(MediaFormat.KEY_ENCODER_DELAY, 0)
                        inputFormat.setInteger(MediaFormat.KEY_ENCODER_PADDING, 0)
                    }
                    val mime = inputFormat.getString(MediaFormat.KEY_MIME)!!
                    // Some Android FLAC extractors already return decoded PCM. Do not send that
                    // through a second codec or let a raw codec replace its PCM format metadata.
                    if (mime == MediaFormat.MIMETYPE_AUDIO_RAW) {
                        // FLAC blocks can contain up to 65535 samples, 8 channels, 32 bits.
                        val buffer = ByteBuffer.allocate(65536 * 8 * 4).order(ByteOrder.LITTLE_ENDIAN)
                        val rate = inputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        val channels = inputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                        val encoding = if (inputFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                            inputFormat.getInteger(MediaFormat.KEY_PCM_ENCODING)
                        } else AudioFormat.ENCODING_PCM_16BIT
                        while (true) {
                            cancel.ensureActive()
                            buffer.clear()
                            val count = extractor.readSampleData(buffer, 0)
                            if (count < 0) break
                            check(count <= buffer.capacity()) { "PCM 추출 버퍼가 부족합니다: $count bytes" }
                            if (count > 0) {
                                buffer.position(0); buffer.limit(count)
                                sink.accept(buffer, rate, channels, encoding)
                            }
                            extractor.advance()
                        }
                    } else {
                        val decoder = MediaCodec.createDecoderByType(mime)
                        codec = decoder
                        decoder.configure(inputFormat, null, null, 0)
                        decoder.start()
                        var format = inputFormat
                        var inputEnded = false
                        var outputEnded = false
                        var endTimestampUs = 0L
                        var lastProgress = System.nanoTime()
                        val info = MediaCodec.BufferInfo()
                        while (!outputEnded) {
                            cancel.ensureActive()
                            if (!inputEnded) {
                                val slot = decoder.dequeueInputBuffer(10000)
                                if (slot >= 0) {
                                    val buffer = decoder.getInputBuffer(slot)!!
                                    buffer.clear()
                                    val count = extractor.readSampleData(buffer, 0)
                                    if (count < 0) {
                                        decoder.queueInputBuffer(slot, 0, 0, endTimestampUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                        inputEnded = true
                                    } else {
                                        decoder.queueInputBuffer(slot, 0, count, extractor.sampleTime, 0)
                                        endTimestampUs = maxOf(endTimestampUs, extractor.sampleTime)
                                        extractor.advance()
                                    }
                                    lastProgress = System.nanoTime()
                                }
                            }
                            val slot = decoder.dequeueOutputBuffer(info, 10000)
                            if (slot == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                                format = decoder.outputFormat
                            } else if (slot >= 0) {
                                try {
                                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                                        val buffer = decoder.getOutputBuffer(slot)!!.duplicate().order(ByteOrder.LITTLE_ENDIAN)
                                        buffer.position(info.offset)
                                        buffer.limit(info.offset + info.size)
                                        sink.accept(buffer.slice().order(ByteOrder.LITTLE_ENDIAN),
                                            format.getInteger(MediaFormat.KEY_SAMPLE_RATE),
                                            format.getInteger(MediaFormat.KEY_CHANNEL_COUNT),
                                            if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) format.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT)
                                    }
                                    outputEnded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                                    lastProgress = System.nanoTime()
                                } finally { decoder.releaseOutputBuffer(slot, false) }
                            }
                            check(System.nanoTime() - lastProgress < 30_000_000_000L) { "오디오 디코더 응답 시간이 초과되었습니다." }
                        }
                    }
                } finally {
                    codec?.release()
                    extractor.release()
                }
            }
            sink.finish()
        }
        check(destination.length() > 0 && destination.length() % 4 == 0L) { "디코딩된 음원이 비어 있거나 손상되었습니다." }
        if (alignment != null) {
            require(alignment.delayFrames >= 0 && alignment.sourceFrames > 0)
            val offset = alignment.delayFrames.toLong() * 4
            val size = alignment.sourceFrames * 4
            require(destination.length() == offset + size + alignment.paddingFrames.toLong() * 4) {
                "AAC 파트의 지연·길이가 일치하지 않습니다."
            }
            RandomAccessFile(destination, "rw").use { file ->
                val bytes = ByteArray(65536)
                var copied = 0L
                while (copied < size) {
                    cancel.ensureActive()
                    val count = minOf(bytes.size.toLong(), size - copied).toInt()
                    file.seek(offset + copied); file.readFully(bytes, 0, count)
                    file.seek(copied); file.write(bytes, 0, count); copied += count
                }
                file.setLength(size)
            }
        }
        return destination.length() / 4
    }

    private fun readWave(file: File, sink: StereoSink, checkCancelled: () -> Unit): Boolean {
        RandomAccessFile(file, "r").use { input ->
            if (input.length() < 12) return false
            val header = ByteArray(12).also { input.readFully(it) }
            if (String(header, 0, 4, Charsets.US_ASCII) != "RIFF" || String(header, 8, 4, Charsets.US_ASCII) != "WAVE") return false
            var encoding = 0
            var channels = 0
            var rate = 0
            var bits = 0
            while (input.filePointer + 8 <= input.length()) {
                checkCancelled()
                val id = ByteArray(4).also { input.readFully(it) }.toString(Charsets.US_ASCII)
                val length = Integer.toUnsignedLong(Integer.reverseBytes(input.readInt()))
                val start = input.filePointer
                check(start + length <= input.length()) { "WAV 청크가 손상되었습니다." }
                if (id == "fmt ") {
                    require(length >= 16) { "WAV 형식 정보가 없습니다." }
                    val data = ByteArray(minOf(length, 40).toInt()).also { input.readFully(it) }
                    val b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
                    encoding = b.short.toInt() and 65535
                    channels = b.short.toInt() and 65535
                    rate = b.int
                    b.position(14)
                    bits = b.short.toInt()
                    if (encoding == 0xfffe && data.size >= 40) encoding = b.getShort(24).toInt()
                } else if (id == "data") {
                    val pcm = when {
                        encoding == 1 && bits == 16 -> AudioFormat.ENCODING_PCM_16BIT
                        encoding == 1 && bits == 8 -> AudioFormat.ENCODING_PCM_8BIT
                        encoding == 1 && bits == 24 -> AudioFormat.ENCODING_PCM_24BIT_PACKED
                        encoding == 1 && bits == 32 -> AudioFormat.ENCODING_PCM_32BIT
                        encoding == 3 && bits == 32 -> AudioFormat.ENCODING_PCM_FLOAT
                        else -> error("지원하지 않는 WAV PCM 형식: $encoding / $bits")
                    }
                    require(channels in 1..8 && rate > 0)
                    val frameBytes = channels * bits / 8
                    require(length % frameBytes == 0L)
                    val bytes = ByteArray(4096 * frameBytes)
                    var remaining = length
                    while (remaining > 0) {
                        checkCancelled()
                        val count = minOf(bytes.size.toLong(), remaining).toInt()
                        input.readFully(bytes, 0, count)
                        sink.accept(ByteBuffer.wrap(bytes, 0, count).order(ByteOrder.LITTLE_ENDIAN), rate, channels, pcm)
                        remaining -= count
                    }
                    return true
                }
                input.seek(start + length + (length and 1))
            }
            error("WAV 데이터 청크가 없습니다.")
        }
    }

    private class StereoSink(val write: (ByteArray, Int) -> Unit) {
        private val bytes = ByteBuffer.allocate(16384).order(ByteOrder.LITTLE_ENDIAN)
        private var inputFrame = 0L
        private var outputFrame = 0L
        private var rate = 0
        private var previousL = 0f
        private var previousR = 0f

        fun accept(input: ByteBuffer, sampleRate: Int, channels: Int, encoding: Int) {
            require(channels in 1..8 && sampleRate > 0)
            require(rate == 0 || rate == sampleRate) { "음원 도중 샘플레이트가 변경되었습니다." }
            rate = sampleRate
            val sampleBytes = when (encoding) {
                AudioFormat.ENCODING_PCM_8BIT -> 1
                AudioFormat.ENCODING_PCM_16BIT -> 2
                AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3
                AudioFormat.ENCODING_PCM_32BIT, AudioFormat.ENCODING_PCM_FLOAT -> 4
                else -> error("지원하지 않는 PCM 인코딩: $encoding")
            }
            require(input.remaining() % (sampleBytes * channels) == 0)
            fun sample(): Float = when (encoding) {
                AudioFormat.ENCODING_PCM_8BIT -> ((input.get().toInt() and 255) - 128) / 128f
                AudioFormat.ENCODING_PCM_16BIT -> input.short / 32768f
                AudioFormat.ENCODING_PCM_FLOAT -> input.float
                AudioFormat.ENCODING_PCM_32BIT -> input.int / 2147483648f
                else -> {
                    val n = (input.get().toInt() and 255) or ((input.get().toInt() and 255) shl 8) or (input.get().toInt() shl 16)
                    n / 8388608f
                }
            }
            while (input.hasRemaining()) {
                val left = sample()
                val right = if (channels == 1) left else sample()
                for (ch in 2 until channels) sample()
                if (rate == PcmMath.RATE) {
                    emit(left, right)
                } else {
                    while (outputFrame.toDouble() * rate / PcmMath.RATE <= inputFrame) {
                        val position = outputFrame.toDouble() * rate / PcmMath.RATE
                        val fraction = (position - (inputFrame - 1)).toFloat().coerceIn(0f, 1f)
                        emit(if (inputFrame == 0L) left else previousL + (left - previousL) * fraction,
                            if (inputFrame == 0L) right else previousR + (right - previousR) * fraction)
                    }
                }
                previousL = left; previousR = right; inputFrame++
            }
        }
        private fun emit(left: Float, right: Float) {
            bytes.putShort(PcmMath.quantize(left)); bytes.putShort(PcmMath.quantize(right)); outputFrame++
            if (!bytes.hasRemaining()) flush()
        }
        private fun flush() { write(bytes.array(), bytes.position()); bytes.clear() }
        fun finish() {
            if (rate > 0 && rate != PcmMath.RATE) {
                val expected = (inputFrame * PcmMath.RATE.toDouble() / rate).toLong()
                while (outputFrame < expected) emit(previousL, previousR)
            }
            flush()
        }
    }
}
