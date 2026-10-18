package app.bandmixer.mk2

import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.audio.ScnetSpectrum
import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPInputStream
import kotlin.math.abs

class ScnetSpectrumTest {
    private fun resource(name: String) = requireNotNull(javaClass.getResourceAsStream("/scnet/$name"))

    @Test fun spectralLayoutNormalizationAndInverseMatchOfficialTorchReference() {
        val pcm = resource("input.pcm").use { it.readBytes() }
        val shorts = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val waveform = FloatArray(2 * PcmMath.SEGMENT)
        for (i in 0 until pcm.size / 4) {
            waveform[i] = shorts.get() / 32768f
            waveform[PcmMath.SEGMENT + i] = shorts.get() / 32768f
        }
        val expected = resource("forward.json").bufferedReader().use { JsonParser.parseReader(it).asJsonObject }
        val input = ByteBuffer.allocateDirect(ScnetSpectrum.INPUT_FLOATS * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        val adapter = ScnetSpectrum()
        val normalization = adapter.forward(waveform, input)
        assertEquals(expected["mean"].asFloat, normalization.mean, 1e-6f)
        assertEquals(expected["std"].asFloat, normalization.std, 1e-6f)
        val indices = expected["indices"].asJsonArray
        val values = expected["values"].asJsonArray
        for (i in 0 until indices.size()) {
            val value = values[i].asFloat
            assertEquals("spectrum index ${indices[i]}", value, input.get(indices[i].asInt), maxOf(2e-4f, abs(value) * 2e-5f))
        }
        val output = ByteBuffer.allocateDirect(ScnetSpectrum.OUTPUT_FLOATS * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        repeat(4) { input.rewind(); output.put(input) }
        val actual = adapter.inverse(output, normalization)
        val reference = GZIPInputStream(resource("roundtrip.f32.gz")).use { it.readBytes() }
        val samples = ByteBuffer.wrap(reference).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
        var maximum = 0f
        for (i in 0 until samples.capacity()) {
            val value = samples.get(i)
            for (stem in 0..3) maximum = maxOf(maximum, abs(actual.get(stem * 2 * PcmMath.SEGMENT + i) - value))
        }
        assertTrue("inverse maximum delta=$maximum", maximum < 2e-5f)
    }

    @Test fun silencePreservesAllFramesWithoutReadingStaleModelOutput() {
        val adapter = ScnetSpectrum()
        val input = java.nio.FloatBuffer.allocate(ScnetSpectrum.INPUT_FLOATS)
        val normalization = adapter.forward(FloatArray(2 * PcmMath.SEGMENT), input)
        assertEquals(0f, normalization.std, 0f)
        assertEquals(0f, normalization.mean, 0f)
        val stale = java.nio.FloatBuffer.allocate(ScnetSpectrum.OUTPUT_FLOATS)
        stale.put(0, Float.NaN)
        val actual = adapter.inverse(stale, normalization)
        assertEquals(8 * PcmMath.SEGMENT, actual.capacity())
        for (i in 0 until actual.capacity()) assertEquals(0f, actual.get(i), 0f)
    }
}
