package app.bandmixer.mk2

import app.bandmixer.mk2.audio.FlacEncoder
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

class FlacRoundTripTest {
    @Test fun preservesReportedFrameCountAndFinalBlock() = runBlocking {
        val directory = File("build/flac-regression").apply { mkdirs() }
        for (frames in listOf(1, 4095, 4096, 4097, 13147776)) {
            val pcm = File(directory, "$frames.pcm")
            val flac = File(directory, "$frames.flac")
            val chunk = ByteBuffer.allocate(4096 * 4).order(ByteOrder.LITTLE_ENDIAN)
            // Changing, stereo, full-range PCM includes the final 4096 frames and partial block.
            pcm.outputStream().buffered().use { output ->
                var offset = 0
                while (offset < frames) {
                    chunk.clear()
                    val count = minOf(4096, frames - offset)
                    for (i in 0 until count) {
                        chunk.putShort(((offset + i) * 97).toShort())
                        chunk.putShort(((offset + i) * 193 + 17).toShort())
                    }
                    output.write(chunk.array(), 0, count * 4)
                    offset += count
                }
            }
            FlacEncoder.encode(pcm, flac)
            FlacEncoder.validateFormat(flac, frames.toLong())
            assertTrue(FlacEncoder.supports(flac))
            var decodedFrames = 0L
            FlacEncoder.decode(flac) { rate, channels, bits, _, count ->
                assertEquals(44100, rate); assertEquals(2, channels); assertEquals(16, bits)
                decodedFrames += count / 4
            }
            assertEquals("frame count $frames", frames.toLong(), decodedFrames)
            FlacEncoder.verify(pcm, flac, File(directory, "verify.pcm"))
            println("PASS: $frames frames; all PCM bytes including final block match")
        }
    }

    @Test fun truncatedFlacIsRejected() = runBlocking {
        val directory = File("build/flac-corrupt").apply { mkdirs() }
        val pcm = File(directory, "input.pcm").apply { writeBytes(ByteArray(4097 * 4) { (it * 97).toByte() }) }
        val flac = File(directory, "input.flac")
        FlacEncoder.encode(pcm, flac)
        java.io.RandomAccessFile(flac, "rw").use { it.setLength(it.length() - 8) }
        var rejected = false
        try { FlacEncoder.verify(pcm, flac, File(directory, "verify.pcm")) }
        catch (_: Exception) { rejected = true }
        assertTrue("truncated final frame must fail verification", rejected)
        assertTrue(pcm.exists())
    }

    @Test fun basicCheckRejectsIncorrectLengthAndFormat() = runBlocking {
        val directory = File("build/flac-format").apply { mkdirs() }
        val pcm = File(directory, "input.pcm").apply { writeBytes(ByteArray(4097 * 4)) }
        val flac = File(directory, "input.flac")
        FlacEncoder.encode(pcm, flac)
        FlacEncoder.validateFormat(flac, 4097)
        fun rejects(action: () -> Unit) {
            var failed = false
            try { action() } catch (_: Exception) { failed = true }
            assertTrue(failed)
        }
        rejects { FlacEncoder.validateFormat(flac, 4096) }
        for ((rate, channels, bits) in listOf(Triple(48000, 2, 16), Triple(44100, 1, 16), Triple(44100, 2, 24))) {
            java.io.RandomAccessFile(flac, "rw").use {
                it.seek(18)
                it.writeLong((rate.toLong() shl 44) or ((channels - 1L) shl 41) or ((bits - 1L) shl 36) or 4097L)
            }
            rejects { FlacEncoder.validateFormat(flac, 4097) }
        }
        val empty = File(directory, "empty.flac").apply { writeBytes(byteArrayOf()) }
        rejects { FlacEncoder.validateFormat(empty, 4097) }
    }

    @Test fun leadingAndTrailingSilenceIsPreserved() = runBlocking {
        val directory = File("build/flac-silence").apply { mkdirs() }
        val frames = 12289
        val bytes = ByteArray(frames * 4)
        val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 4096 until 8193) {
            buffer.putShort(i * 4, (i * 97).toShort())
            buffer.putShort(i * 4 + 2, (i * 193).toShort())
        }
        val pcm = File(directory, "input.pcm").apply { writeBytes(bytes) }
        val flac = File(directory, "input.flac")
        FlacEncoder.encode(pcm, flac)
        FlacEncoder.validateFormat(flac, frames.toLong())
        FlacEncoder.verify(pcm, flac, File(directory, "verify.pcm"))
    }
}
