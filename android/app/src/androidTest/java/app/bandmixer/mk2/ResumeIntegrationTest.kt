package app.bandmixer.mk2

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.separation.OnDeviceSeparator
import app.bandmixer.mk2.separation.SeparationResumeCache
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class ResumeIntegrationTest {
    @Test fun actualModelResumesIdenticallyWithValidOrMissingOverlap() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val dir = File(context.cacheDir, "resume-model-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val frames = PcmMath.STRIDE + 1234
            val source = File(dir, "input.wav")
            val dataBytes = frames * 4
            val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
            header.put("RIFF".toByteArray()).putInt(dataBytes + 36).put("WAVEfmt ".toByteArray()).putInt(16)
                .putShort(1).putShort(2).putInt(44100).putInt(176400).putShort(4).putShort(16)
                .put("data".toByteArray()).putInt(dataBytes)
            source.outputStream().buffered().use { output ->
                output.write(header.array())
                val buffer = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN)
                repeat(frames) { i ->
                    val sample = (kotlin.math.sin(i * 0.04) * 10000).toInt().toShort()
                    buffer.clear(); buffer.putShort(sample); buffer.putShort(sample); output.write(buffer.array())
                }
            }
            val root = File(dir, "resume")
            val separator = OnDeviceSeparator(context, root)
            val owner = UUID.randomUUID().toString()
            val expected = separator.separatePcm(source, File(dir, "complete"), owner) { _, _, _ -> }.files.map { SeparationResumeCache.hash(it.readBytes()) }
            for (corruptOverlap in listOf(false, true)) {
                SeparationResumeCache(root).remove(owner)
                val interrupted = launch(Dispatchers.IO) {
                    separator.separatePcm(source, File(dir, "interrupted"), owner) { stage, _, _ ->
                        if (stage == "separating") throw CancellationException("test interruption after committed chunk")
                    }
                }
                interrupted.join(); assertTrue(interrupted.isCancelled)
                if (corruptOverlap) root.listFiles()!!.forEach { File(it, "overlap.bin").delete() }
                var resumed = false
                val actual = separator.separatePcm(source, File(dir, "retried"), owner) { stage, _, _ -> if (stage == "resuming") resumed = true }
                assertTrue(resumed)
                assertEquals(expected, actual.files.map { SeparationResumeCache.hash(it.readBytes()) })
            }
        } finally { dir.deleteRecursively() }
    }
}
