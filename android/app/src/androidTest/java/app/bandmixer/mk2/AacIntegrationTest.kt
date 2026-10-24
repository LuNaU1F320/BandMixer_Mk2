package app.bandmixer.mk2

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.bandmixer.mk2.audio.AacEncoder
import app.bandmixer.mk2.audio.AudioPcm
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.math.abs

@RunWith(AndroidJUnit4::class)
class AacIntegrationTest {
    @Test fun frameBoundariesAndFourStemImpulseAlignment() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val dir = File(context.cacheDir, "aac-test-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            for (frames in listOf(1, 1023, 1024, 1025, 44100)) {
                val input = ByteBuffer.allocate(frames * 4).order(ByteOrder.LITTLE_ENDIAN)
                val impulse = if (frames > 2048) 2048 else 0
                input.putShort(impulse * 4, 24000.toShort()); input.putShort(impulse * 4 + 2, 24000.toShort())
                val pcm = File(dir, "input.pcm").apply { writeBytes(input.array()) }
                val peaks = mutableListOf<Int>()
                repeat(4) { stem ->
                    val encoded = File(dir, "$stem.m4a")
                    val alignment = AacEncoder.encode(pcm, encoded)
                    val output = File(dir, "$stem.pcm")
                    assertEquals(frames.toLong(), AudioPcm.decode(encoded, output, alignment))
                    val samples = ByteBuffer.wrap(output.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                    val peak = (0 until frames).maxBy { abs(samples.get(it * 2).toInt()) }
                    assertEquals("AAC start frame for $frames", impulse, peak)
                    peaks += peak
                }
                assertEquals(1, peaks.distinct().size)
            }
            assertFalse(dir.listFiles()!!.any { it.extension in listOf("wav", "flac") || it.name.startsWith(".aac-probe") })
        } finally { dir.deleteRecursively() }
    }
}
