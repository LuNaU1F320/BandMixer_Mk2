package app.bandmixer.mk2.audio

import java.nio.ByteBuffer
import java.nio.FloatBuffer
import java.io.DataInputStream
import java.io.DataOutputStream

/** Fixed-model overlap synthesis; arrays and weights live for one song, not one chunk. */
internal class StemOverlapAdd {
    private val n = PcmMath.SEGMENT
    private val window = FloatArray(n) { PcmMath.weight(it) }
    private val weights = FloatArray(n)
    private val sums = Array(4) { Array(2) { FloatArray(n) } }
    private val channel = FloatArray(n)

    fun add(data: FloatBuffer, length: Int) {
        require(length in 1..n && data.capacity() == 8 * n)
        for (i in 0 until length) weights[i] += window[i]
        for (stem in 0..3) for (ch in 0..1) {
            data.position(PcmMath.tensorIndex(stem, ch, 0))
            data.get(channel, 0, length)
            val destination = sums[stem][ch]
            for (i in 0 until length) destination[i] += channel[i] * window[i]
        }
    }

    fun write(stem: Int, count: Int, buffer: ByteBuffer) {
        buffer.clear()
        val left = sums[stem][0]
        val right = sums[stem][1]
        for (i in 0 until count) {
            buffer.putShort(PcmMath.quantize(left[i] / weights[i]))
            buffer.putShort(PcmMath.quantize(right[i] / weights[i]))
        }
    }

    fun advance(count: Int) {
        for (stem in sums) for (channel in stem) {
            System.arraycopy(channel, count, channel, 0, n - count)
            java.util.Arrays.fill(channel, n - count, n, 0f)
        }
        System.arraycopy(weights, count, weights, 0, n - count)
        java.util.Arrays.fill(weights, n - count, n, 0f)
    }

    fun save(output: DataOutputStream) {
        val tail = n - PcmMath.STRIDE
        for (i in 0 until tail) output.writeFloat(weights[i])
        for (stem in sums) for (samples in stem) for (i in 0 until tail) output.writeFloat(samples[i])
    }

    fun restore(input: DataInputStream) {
        val tail = n - PcmMath.STRIDE
        for (i in 0 until tail) weights[i] = input.readFloat().also { require(it.isFinite()) }
        for (stem in sums) for (samples in stem) for (i in 0 until tail) samples[i] = input.readFloat().also { require(it.isFinite()) }
    }
}
