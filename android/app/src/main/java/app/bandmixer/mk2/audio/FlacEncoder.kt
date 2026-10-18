package app.bandmixer.mk2.audio

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import net.sourceforge.javaflacencoder.EncodingConfiguration
import net.sourceforge.javaflacencoder.FLACEncoder
import net.sourceforge.javaflacencoder.FLACFileOutputStream
import net.sourceforge.javaflacencoder.StreamConfiguration
import org.jflac.FLACDecoder
import org.jflac.PCMProcessor
import org.jflac.metadata.StreamInfo
import org.jflac.util.ByteData
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Streaming FLAC with an explicit final-block flush, independent of device MediaCodec EOS. */
object FlacEncoder {
    suspend fun encode(pcm: File, target: File) {
        require(pcm.length() > 0 && pcm.length() % PcmMath.FRAME_BYTES == 0L)
        val context = currentCoroutineContext()
        val encoder = FLACEncoder()
        // Keep the library's bookkeeping manager initialized; encodeSamples itself is synchronous.
        check(encoder.setThreadCount(1))
        check(encoder.setStreamConfiguration(StreamConfiguration().apply {
            setChannelCount(2); setSampleRate(PcmMath.RATE); setBitsPerSample(16)
            setMinBlockSize(4096); setMaxBlockSize(4096)
        }))
        val configuration = EncodingConfiguration().apply {
            // Fixed predictors avoid exhaustive LPC search on mobile; encoding remains lossless.
            setSubframeType(EncodingConfiguration.SubframeType.FIXED)
        }
        check(encoder.setEncodingConfiguration(configuration))
        FLACFileOutputStream(target).use { output ->
            encoder.setOutputStream(output)
            encoder.openFLACStream()
            pcm.inputStream().buffered().use { input ->
                val bytes = ByteArray(4096 * PcmMath.FRAME_BYTES)
                val samples = IntArray(8192)
                val shorts = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                var remaining = pcm.length()
                var encodedFrames = 0L
                while (remaining > 0) {
                    context.ensureActive()
                    val count = minOf(bytes.size.toLong(), remaining).toInt()
                    var read = 0
                    while (read < count) {
                        val n = input.read(bytes, read, count - read)
                        check(n > 0) { "원본 PCM 파일이 중간에 끝났습니다." }
                        read += n
                    }
                    shorts.position(0)
                    for (i in 0 until count / 2) samples[i] = shorts.get().toInt()
                    encoder.addSamples(samples, count / PcmMath.FRAME_BYTES)
                    val available = encoder.fullBlockSamplesAvailableToEncode()
                    if (available > 0) {
                        val encoded = encoder.encodeSamples(available, false)
                        check(encoded == available) { "FLAC 블록을 끝까지 인코딩하지 못했습니다." }
                        encodedFrames += encoded
                    }
                    remaining -= count
                }
                context.ensureActive()
                val pending = (pcm.length() / PcmMath.FRAME_BYTES - encodedFrames).toInt()
                check(pending in 0..4095)
                if (pending in 1..4) {
                    configuration.setSubframeType(EncodingConfiguration.SubframeType.VERBATIM)
                    check(encoder.setEncodingConfiguration(configuration))
                }
                val finalFrames = encoder.encodeSamples(pending, true)
                check(finalFrames == pending) { "FLAC 마지막 블록을 저장하지 못했습니다." }
                encodedFrames += finalFrames
                check(encodedFrames == pcm.length() / PcmMath.FRAME_BYTES) { "FLAC 인코딩 프레임 수가 다릅니다." }
            }
        }
    }

    /** Desktop-style registration check: read STREAMINFO without decoding audio frames. */
    fun validateFormat(file: File, expectedFrames: Long) {
        require(expectedFrames > 0)
        check(file.isFile && file.length() > 42) { "FLAC 파일이 없거나 비어 있습니다." }
        file.inputStream().buffered(4096).use { input ->
            val info = FLACDecoder(input).readStreamInfo()
            check(info.sampleRate == PcmMath.RATE && info.channels == 2 && info.bitsPerSample == 16) {
                "FLAC 형식이 올바르지 않습니다: ${info.sampleRate}Hz / ${info.channels}채널 / ${info.bitsPerSample}bit"
            }
            check(info.totalSamples == expectedFrames) {
                "FLAC 파일에 기록된 음원 길이가 다릅니다: 원본 $expectedFrames / 파일 ${info.totalSamples} 프레임"
            }
        }
    }

    fun supports(file: File): Boolean {
        if (file.length() < 42) return false
        val header = ByteArray(42)
        file.inputStream().use { input ->
            var read = 0
            while (read < header.size) {
                val count = input.read(header, read, header.size - read)
                if (count < 0) return false
                read += count
            }
        }
        if (!header.copyOfRange(0, 4).contentEquals(byteArrayOf(102, 76, 97, 67))) return false
        val bits = (((header[20].toInt() and 1) shl 4) or ((header[21].toInt() and 255) ushr 4)) + 1
        return bits in listOf(8, 16, 24)
    }

    suspend fun decode(source: File, consume: (Int, Int, Int, ByteArray, Int) -> Unit) {
        val context = currentCoroutineContext()
        source.inputStream().buffered(65536).use { input ->
            val decoder = FLACDecoder(input)
            var metadata: StreamInfo? = null
            var emittedFrames = 0L
            decoder.addPCMProcessor(object : PCMProcessor {
                override fun processStreamInfo(info: StreamInfo) {
                    context.ensureActive()
                    require(info.bitsPerSample in listOf(8, 16, 24) && info.channels in 1..8 && info.sampleRate > 0)
                    metadata = info
                }
                override fun processPCM(pcm: ByteData) {
                    context.ensureActive()
                    val info = checkNotNull(metadata)
                    val frameBytes = info.channels * info.bitsPerSample / 8
                    check(pcm.len % frameBytes == 0)
                    consume(info.sampleRate, info.channels, info.bitsPerSample, pcm.data, pcm.len)
                    emittedFrames += pcm.len / frameBytes
                }
            })
            decoder.decode()
            context.ensureActive()
            val info = checkNotNull(metadata) { "FLAC STREAMINFO가 없습니다." }
            check(decoder.badFrames == 0) { "FLAC 프레임 CRC 검증에 실패했습니다: ${decoder.badFrames}" }
            check(info.totalSamples == 0L || emittedFrames == info.totalSamples) {
                "FLAC 파일 프레임이 누락되었습니다: 헤더 ${info.totalSamples} / 실제 $emittedFrames"
            }
        }
    }

    suspend fun verify(pcm: File, flac: File, decoded: File) {
        try {
            decoded.outputStream().buffered().use { output ->
                decode(flac) { rate, channels, bits, bytes, count ->
                    check(rate == PcmMath.RATE && channels == 2 && bits == 16)
                    output.write(bytes, 0, count)
                }
            }
            check(pcm.length() == decoded.length()) {
                val expected = pcm.length() / PcmMath.FRAME_BYTES
                val actual = decoded.length() / PcmMath.FRAME_BYTES
                "FLAC 변환 후 음원 길이가 달라졌습니다. 원본 $expected 프레임 / 결과 $actual 프레임 / 차이 ${actual - expected} 프레임. 원본을 보존합니다."
            }
            val context = currentCoroutineContext()
            pcm.inputStream().buffered().use { original ->
                decoded.inputStream().buffered().use { result ->
                    val a = ByteArray(16384); val b = ByteArray(16384)
                    while (true) {
                        context.ensureActive()
                        val count = original.read(a)
                        if (count < 0) break
                        var read = 0
                        while (read < count) {
                            val n = result.read(b, read, count - read)
                            check(n > 0); read += n
                        }
                        check((0 until count).all { a[it] == b[it] }) { "FLAC 변환 후 PCM 데이터가 달라졌습니다. 원본을 보존합니다." }
                    }
                }
            }
        } finally { decoded.delete() }
    }
}
