package app.bandmixer.mk2

import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.audio.PlaybackLoopRange
import org.junit.Assert.*
import org.junit.Test

class PlaybackLoopRangeTest {
    @Test fun blocksStopExactlyAtExclusiveBAndResumeAtA() {
        val range = PlaybackLoopRange.fromSeconds(1.0, 2.0, 3L * PcmMath.RATE)!!
        var frame = range.startFrame
        var written = 0L
        while (frame < range.endFrame) {
            val count = range.chunkFrames(frame, 2048)
            assertTrue(count in 1..2048)
            assertTrue(frame + count <= range.endFrame)
            frame += count; written += count
        }
        assertEquals(PcmMath.RATE.toLong(), written)
        assertEquals(range.startFrame, range.position(frame))
        assertEquals(range.startFrame, range.position(0))
        assertEquals(range.startFrame, range.position(3L * PcmMath.RATE))
    }
    @Test fun shortAndEndOfSongRangesStillProduceCompleteCycles() {
        val range = PlaybackLoopRange.fromSeconds(0.0, 1.0 / PcmMath.RATE, 1)!!
        var frame = 0L
        repeat(8) {
            frame = range.position(frame)
            assertEquals(0L, frame)
            assertEquals(1, range.chunkFrames(frame, 2048))
            frame++
        }
    }
    @Test fun invalidRangesDoNotEnableLooping() {
        for ((start, end) in listOf(2.0 to 1.0, 1.0 to 1.0, -1.0 to 1.0, Double.NaN to 1.0, 0.0 to Double.POSITIVE_INFINITY)) {
            assertNull(PlaybackLoopRange.fromSeconds(start, end, 3L * PcmMath.RATE))
        }
        assertNull(PlaybackLoopRange.fromSeconds(0.0, 1.0, 0))
        assertNull(PlaybackLoopRange.fromSeconds(4.0, 5.0, PcmMath.RATE.toLong()))
    }
}
