package app.bandmixer.mk2

import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.bandmixer.mk2.audio.AudioPcm
import app.bandmixer.mk2.audio.FlacEncoder
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.library.TrackManager
import app.bandmixer.mk2.separation.LibraryFlacConversion
import app.bandmixer.mk2.separation.OnDeviceSeparator
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class AudioIntegrationTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext

    private fun wave(file: File, frames: Int, rate: Int = 44100, channels: Int = 2) {
        val size = frames * channels * 2
        val header = ByteBuffer.allocate(56).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray()).putInt(size + 48).put("WAVE".toByteArray())
        header.put("JUNK".toByteArray()).putInt(4).putInt(123)
        header.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(channels.toShort())
        header.putInt(rate).putInt(rate * channels * 2).putShort((channels * 2).toShort()).putShort(16)
        header.put("data".toByteArray()).putInt(size)
        file.outputStream().buffered().use { output ->
            output.write(header.array())
            val pcm = ByteBuffer.allocate(2).order(ByteOrder.LITTLE_ENDIAN)
            for (i in 0 until frames) for (ch in 0 until channels) {
                pcm.clear(); pcm.putShort(((i * 97 + ch * 13) % 65536 - 32768).toShort()); output.write(pcm.array())
            }
        }
    }

    @Test fun waveChunksAndFlacRoundTrip() = runBlocking {
        val dir = File(context.cacheDir, "test-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val wav = File(dir, "test.wav"); wave(wav, 100001)
            val pcm = File(dir, "test.pcm")
            assertEquals(100001L, AudioPcm.decode(wav, pcm))
            val flac = File(dir, "test.flac")
            FlacEncoder.encode(pcm, flac)
            FlacEncoder.verify(pcm, flac, File(dir, "verify.pcm"))
            assertTrue(flac.length() < wav.length())
            val mono = File(dir, "mono.wav"); wave(mono, 48000, 48000, 1)
            val stereo = File(dir, "stereo.pcm")
            assertEquals(44100L, AudioPcm.decode(mono, stereo))
            val shorts = ByteBuffer.wrap(stereo.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            while (shorts.hasRemaining()) assertEquals(shorts.get(), shorts.get())
        } finally { dir.deleteRecursively() }
    }

    @Test fun flacRoundTripPreservesFramesAcrossCodecBlockBoundaries() = runBlocking {
        val dir = File(context.cacheDir, "flac-boundary-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            for (frames in listOf(1, 4095, 4096, 4097, 100001)) {
                val wav = File(dir, "$frames.wav"); wave(wav, frames)
                val pcm = File(dir, "$frames.pcm")
                assertEquals(frames.toLong(), AudioPcm.decode(wav, pcm))
                val flac = File(dir, "$frames.flac")
                FlacEncoder.encode(pcm, flac)
                val decoded = File(dir, "verify.pcm")
                assertEquals("FLAC frame count for $frames", frames.toLong(), AudioPcm.decode(flac, decoded))
                FlacEncoder.verify(pcm, flac, decoded)
            }
        } finally { dir.deleteRecursively() }
    }

    @Test fun existingWavConversionCommitsAllPartsAndCancellationPreservesOriginals() = runBlocking {
        val store = TrackManager.get(context)
        val id = UUID.randomUUID().toString()
        val directory = File(store.rootDir, id).apply { mkdirs() }
        try {
            val originals = PcmMath.STEMS.map { File(directory, "$it.wav").also { file -> wave(file, 44100) } }
            store.addTrack("변환 테스트", 1.0, originals, id)
            store.addTrack("중복", 1.0, originals, id)
            assertEquals(1, store.getLibrary().tracks.count { it.id == id })
            val before = store.getTrack(id)!!.stems
            val job = launch { LibraryFlacConversion.convert(context, id) { _, _, _ -> cancel() } }
            job.join()
            assertEquals(before, store.getTrack(id)!!.stems)
            assertTrue(originals.all { it.exists() })
            LibraryFlacConversion.convert(context, id) { _, _, _ -> }
            assertTrue(originals.none { it.exists() })
            assertTrue(PcmMath.STEMS.all { store.getStemFile(id, it).extension == "flac" })
            assertEquals("변환 테스트", store.getTrack(id)!!.title)
        } finally { store.deleteTrack(id); directory.deleteRecursively() }
    }

    @Test fun bundledModelProducesFourRealParts() = runBlocking {
        val dir = File(context.cacheDir, "separation-test-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val assets = InstrumentationRegistry.getInstrumentation().context.assets
            val wav = File(dir, "input.wav")
            assets.open("reference/input.wav").use { input -> wav.outputStream().use { input.copyTo(it) } }
            val owner = UUID.randomUUID().toString()
            val result = OnDeviceSeparator(context, File(dir, "resume")).separatePcm(wav, File(dir, "stems"), owner) { _, _, _ -> }
            assertEquals(44100L, result.frames)
            assertEquals(listOf("0.pcm", "1.pcm", "2.pcm", "3.pcm"), result.files.map { it.name })
            val hashes = result.files.mapIndexed { i, file ->
                val pcm = file
                assertEquals(44100L * 4, pcm.length())
                val actual = ByteBuffer.wrap(pcm.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                val expected = assets.open("reference/${PcmMath.STEMS[i]}.pcm").use { input ->
                    ByteBuffer.wrap(input.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                }
                // SCNet reference includes the first frame; allow FFT/runtime rounding only.
                var maximumDifference = 0
                while (actual.hasRemaining()) maximumDifference = maxOf(maximumDifference,
                    kotlin.math.abs(actual.get().toInt() - expected.get().toInt()))
                assertTrue("${PcmMath.STEMS[i]} reference delta=$maximumDifference", maximumDifference <= 64)
                java.security.MessageDigest.getInstance("SHA-256").digest(pcm.readBytes()).toList()
            }
            assertTrue(hashes.distinct().size > 1)
        } finally { dir.deleteRecursively() }
    }
}
