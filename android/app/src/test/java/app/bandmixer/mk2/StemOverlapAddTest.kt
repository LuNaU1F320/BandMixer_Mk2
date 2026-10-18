package app.bandmixer.mk2

import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.audio.StemOverlapAdd
import org.junit.Assert.assertArrayEquals
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

class StemOverlapAddTest {
    @Test fun optimizedSynthesisMatchesPreviousPcmExactlyAcrossOverlapsAndPadding() {
        val n = PcmMath.SEGMENT
        val optimized = StemOverlapAdd()
        val sums = Array(4) { Array(2) { FloatArray(n) } }
        val weights = FloatArray(n)
        val actual = ByteBuffer.allocate(PcmMath.STRIDE * 4).order(ByteOrder.LITTLE_ENDIAN)
        val expected = ByteBuffer.allocate(PcmMath.STRIDE * 4).order(ByteOrder.LITTLE_ENDIAN)
        for ((chunk, length) in listOf(n, PcmMath.STRIDE + 7, 17).withIndex()) {
            val data = FloatArray(8 * n) { ((it + chunk * 17) % 4096 - 2048) / 2048f }
            optimized.add(FloatBuffer.wrap(data), length)
            for (i in 0 until length) {
                val weight = PcmMath.weight(i)
                weights[i] += weight
                for (stem in 0..3) for (ch in 0..1) {
                    sums[stem][ch][i] += data[PcmMath.tensorIndex(stem, ch, i)] * weight
                }
            }
            val count = minOf(PcmMath.STRIDE, length)
            for (stem in 0..3) {
                optimized.write(stem, count, actual)
                expected.clear()
                for (i in 0 until count) for (ch in 0..1) {
                    expected.putShort(PcmMath.quantize(sums[stem][ch][i] / weights[i]))
                }
                assertArrayEquals("chunk=$chunk stem=$stem", expected.array().copyOf(count * 4), actual.array().copyOf(count * 4))
                for (ch in 0..1) {
                    System.arraycopy(sums[stem][ch], count, sums[stem][ch], 0, n - count)
                    java.util.Arrays.fill(sums[stem][ch], n - count, n, 0f)
                }
            }
            optimized.advance(count)
            System.arraycopy(weights, count, weights, 0, n - count)
            java.util.Arrays.fill(weights, n - count, n, 0f)
        }
    }
}
