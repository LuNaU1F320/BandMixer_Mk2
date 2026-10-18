package app.bandmixer.mk2.audio

import java.nio.FloatBuffer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Official SCNet rectangular, orthonormal STFT contract for a fixed 7.8-second chunk. */
internal class ScnetSpectrum {
    companion object {
        const val FFT = 4096
        const val HOP = 1024
        const val BINS = 2049
        const val FRAMES = 338
        const val PLANE = BINS * FRAMES
        const val INPUT_FLOATS = 4 * PLANE
        const val OUTPUT_FLOATS = 16 * PLANE
    }
    data class Normalization(val mean: Float, val std: Float)

    private val n = PcmMath.SEGMENT
    private val paddedLength = (FRAMES - 1) * HOP
    private val spectrum = FloatArray(INPUT_FLOATS)
    private val complex = FloatArray(FFT * 2)
    private val realPlane = FloatArray(PLANE)
    private val imaginaryPlane = FloatArray(PLANE)
    private val waveform = FloatArray(8 * n)
    private val waveformBuffer = FloatBuffer.wrap(waveform)
    private val counts = IntArray(n) { i ->
        val last = minOf(FRAMES - 1, (i + FFT / 2) / HOP)
        val first = maxOf(0, (i + FFT / 2 - FFT + HOP) / HOP)
        last - first + 1
    }
    private val reversed = IntArray(FFT) { Integer.reverse(it) ushr 20 }
    private val cosine = FloatArray(FFT / 2) { cos(2 * PI * it / FFT).toFloat() }
    private val sine = FloatArray(FFT / 2) { sin(2 * PI * it / FFT).toFloat() }

    private fun transform(inverse: Boolean) {
        for (i in 0 until FFT) {
            val j = reversed[i]
            if (j > i) {
                val re = complex[2 * i]; val im = complex[2 * i + 1]
                complex[2 * i] = complex[2 * j]; complex[2 * i + 1] = complex[2 * j + 1]
                complex[2 * j] = re; complex[2 * j + 1] = im
            }
        }
        var size = 2
        while (size <= FFT) {
            val half = size / 2
            val step = FFT / size
            var base = 0
            while (base < FFT) {
                for (k in 0 until half) {
                    val angle = k * step
                    val c = cosine[angle]
                    val s = if (inverse) sine[angle] else -sine[angle]
                    val even = 2 * (base + k)
                    val odd = 2 * (base + k + half)
                    val re = complex[odd] * c - complex[odd + 1] * s
                    val im = complex[odd] * s + complex[odd + 1] * c
                    val previousRe = complex[even]; val previousIm = complex[even + 1]
                    complex[even] = previousRe + re; complex[even + 1] = previousIm + im
                    complex[odd] = previousRe - re; complex[odd + 1] = previousIm - im
                }
                base += size
            }
            size *= 2
        }
        for (i in complex.indices) complex[i] *= 1f / 64f
    }

    fun forward(input: FloatArray, destination: FloatBuffer): Normalization {
        require(input.size == 2 * n && destination.capacity() == INPUT_FLOATS)
        var sum = 0.0
        for (ch in 0..1) for (frame in 0 until FRAMES) {
            var nonzero = false
            for (i in 0 until FFT) {
                var position = frame * HOP + i - FFT / 2
                if (position < 0) position = -position
                if (position >= paddedLength) position = 2 * paddedLength - 2 - position
                val sample = if (position < n) input[ch * n + position] else 0f
                complex[2 * i] = sample; complex[2 * i + 1] = 0f
                if (sample != 0f) nonzero = true
            }
            if (nonzero) transform(false)
            for (bin in 0 until BINS) {
                val re = complex[2 * bin]; val im = complex[2 * bin + 1]
                spectrum[(ch * 2) * PLANE + bin * FRAMES + frame] = re
                spectrum[(ch * 2 + 1) * PLANE + bin * FRAMES + frame] = im
                sum += re.toDouble() + im
            }
        }
        val mean = (sum / INPUT_FLOATS).toFloat()
        var variance = 0.0
        for (sample in spectrum) {
            val difference = sample.toDouble() - mean
            variance += difference * difference
        }
        val std = sqrt(variance / (INPUT_FLOATS - 1)).toFloat()
        val divisor = std + 1e-5f
        for (i in spectrum.indices) spectrum[i] = (spectrum[i] - mean) / divisor
        destination.clear(); destination.put(spectrum); destination.rewind()
        return Normalization(mean, std)
    }

    /** Output remains in model order: drums, bass, other, vocals. */
    fun inverse(output: FloatBuffer, normalization: Normalization): FloatBuffer {
        require(output.capacity() == OUTPUT_FLOATS)
        waveform.fill(0f)
        if (normalization.std == 0f && normalization.mean == 0f) {
            waveformBuffer.clear()
            return waveformBuffer
        }
        for (stem in 0..3) for (ch in 0..1) {
            output.position((stem * 4 + ch * 2) * PLANE)
            output.get(realPlane); output.get(imaginaryPlane)
            val channelOffset = (stem * 2 + ch) * n
            for (frame in 0 until FRAMES) {
                for (bin in 0 until BINS) {
                    val re = realPlane[bin * FRAMES + frame] * normalization.std + normalization.mean
                    val im = imaginaryPlane[bin * FRAMES + frame] * normalization.std + normalization.mean
                    complex[2 * bin] = re
                    complex[2 * bin + 1] = if (bin == 0 || bin == FFT / 2) 0f else im
                    if (bin > 0 && bin < FFT / 2) {
                        complex[2 * (FFT - bin)] = re
                        complex[2 * (FFT - bin) + 1] = -im
                    }
                }
                transform(true)
                val start = frame * HOP - FFT / 2
                val first = maxOf(0, -start)
                val last = minOf(FFT, n - start)
                for (i in first until last) waveform[channelOffset + start + i] += complex[2 * i]
            }
            for (i in 0 until n) waveform[channelOffset + i] /= counts[i].toFloat()
        }
        waveformBuffer.clear()
        return waveformBuffer
    }
}
