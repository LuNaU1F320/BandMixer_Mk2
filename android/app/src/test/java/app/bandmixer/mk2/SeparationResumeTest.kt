package app.bandmixer.mk2

import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.audio.StemOverlapAdd
import app.bandmixer.mk2.separation.SeparationResumeCache
import org.junit.Assert.*
import org.junit.Test
import java.io.*
import java.nio.file.Files
import java.util.UUID
import java.nio.FloatBuffer
import java.nio.ByteBuffer
import java.nio.ByteOrder

class SeparationResumeTest {
    private fun fixture(test: (File, File, String) -> Unit) {
        val root = Files.createTempDirectory("resume-test").toFile()
        try {
            val source = File(root, "source.pcm").apply { writeBytes(ByteArray((PcmMath.STRIDE + 100) * 4)) }
            test(File(root, "resume"), source, UUID.randomUUID().toString())
        } finally { root.deleteRecursively() }
    }
    private fun chunk(cache: SeparationResumeCache, count: Int, synthesis: StemOverlapAdd) {
        val bytes = ByteArray(count * 4) { (it % 127).toByte() }
        cache.pcm.forEach { it.appendBytes(bytes) }
        cache.commit(count.toLong(), count, List(4) { SeparationResumeCache.hash(bytes) }, synthesis)
    }
    @Test fun crashTailTruncatesToCommittedOffsetAndOwnershipTransfers() = fixture { root, source, owner ->
        val first = SeparationResumeCache(root); assertEquals(0L, first.prepare(source, byteArrayOf(1), owner))
        chunk(first, PcmMath.STRIDE, StemOverlapAdd())
        first.pcm.forEach { it.appendBytes(byteArrayOf(1,2,3,4)) }
        val next = SeparationResumeCache(root); val newOwner = UUID.randomUUID().toString()
        assertEquals(PcmMath.STRIDE.toLong(), next.prepare(source, byteArrayOf(1), newOwner))
        assertTrue(next.pcm.all { it.length() == PcmMath.STRIDE * 4L })
        next.remove(owner); assertTrue(next.directory.exists())
        next.remove(newOwner); assertFalse(next.directory.exists())
    }
    @Test fun corruptedPcmRestartsAndChangedModelReplacesOnlyResume() = fixture { root, source, owner ->
        val first = SeparationResumeCache(root); first.prepare(source, byteArrayOf(1), owner)
        chunk(first, PcmMath.STRIDE, StemOverlapAdd())
        RandomAccessFile(first.pcm.first(), "rw").use { it.writeByte(99) }
        val next = SeparationResumeCache(root); assertEquals(0L, next.prepare(source, byteArrayOf(1), owner))
        val old = next.directory
        val retained = File(root, "unrelated.txt").apply { writeText("keep") }
        assertEquals(0L, next.prepare(source, byteArrayOf(2), owner))
        assertFalse(old.exists()); assertEquals("keep", retained.readText())
    }
    @Test fun overlapRoundTripAndDamagedOverlapUsesFallbackSignal() = fixture { root, source, owner ->
        val first = SeparationResumeCache(root); first.prepare(source, byteArrayOf(1), owner)
        val synthesis = StemOverlapAdd()
        synthesis.add(FloatBuffer.wrap(FloatArray(8 * PcmMath.SEGMENT) { 0.25f }), PcmMath.SEGMENT)
        synthesis.advance(PcmMath.STRIDE)
        chunk(first, PcmMath.STRIDE, synthesis)
        val next = SeparationResumeCache(root); next.prepare(source, byteArrayOf(1), owner)
        val restored = StemOverlapAdd(); assertTrue(next.restore(restored))
        val expected = ByteBuffer.allocate(400).order(ByteOrder.LITTLE_ENDIAN)
        val actual = ByteBuffer.allocate(400).order(ByteOrder.LITTLE_ENDIAN)
        synthesis.write(0, 100, expected); restored.write(0, 100, actual)
        assertArrayEquals(expected.array(), actual.array())
        File(next.directory, "overlap.bin").writeText("bad")
        assertFalse(next.restore(StemOverlapAdd()))
        assertEquals(PcmMath.STRIDE.toLong(), next.prepare(source, byteArrayOf(1), owner))
    }
    @Test fun cancellationDuringHashPreservesPreviousCache() = fixture { root, source, owner ->
        val first = SeparationResumeCache(root); first.prepare(source, byteArrayOf(1), owner)
        chunk(first, PcmMath.STRIDE, StemOverlapAdd())
        assertThrows(kotlinx.coroutines.CancellationException::class.java) {
            first.prepare(source, byteArrayOf(2), owner) { throw kotlinx.coroutines.CancellationException() }
        }
        assertTrue(first.directory.exists())
    }
}
