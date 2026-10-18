package app.bandmixer.mk2

import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.separation.YouTubeDownloader
import org.junit.Assert.*
import org.junit.Test

class AudioContractsTest {
    @Test fun originalDisplayNamesSurviveImport() {
        assertEquals("한글 노래_라이브 2026", PcmMath.title("한글 노래_라이브 2026.wav"))
        assertEquals("song.live", PcmMath.title("song.live.flac"))
        assertEquals("확장자 없음", PcmMath.title("확장자 없음"))
    }
    @Test fun finalShortChunkUsesFullTensorChannelStride() {
        val lastFrame = 100
        assertEquals(7 * 343980 + lastFrame, PcmMath.tensorIndex(0, 1, lastFrame))
        assertEquals(lastFrame, PcmMath.tensorIndex(1, 0, lastFrame))
        assertEquals(4 * 343980 + lastFrame, PcmMath.tensorIndex(3, 0, lastFrame))
        assertTrue(PcmMath.weight(0) > 0f)
        assertTrue(PcmMath.weight(343979) > 0f)
    }
    @Test fun pcm16RoundTripPreservesEverySample() {
        for (sample in -32768..32767) assertEquals(sample.toShort(), PcmMath.quantize(sample / 32768f))
        assertEquals(32767.toShort(), PcmMath.quantize(2f))
        assertEquals((-32768).toShort(), PcmMath.quantize(-2f))
    }
    @Test fun youtubeLinksAreParsedByHostAndPath() {
        val downloader = YouTubeDownloader()
        val id = "jNQXAC9IVRw"
        for (url in listOf("https://www.youtube.com/watch?v=$id&list=abc", "https://youtu.be/$id?si=123",
            "https://m.youtube.com/shorts/$id", "https://youtube.com/live/$id", id)) {
            assertEquals(url, id, downloader.extractVideoId(url))
        }
        assertNull(downloader.extractVideoId("https://youtube.com.evil.example/watch?v=$id"))
        assertNull(downloader.extractVideoId("https://youtube.com/watch?v=bad"))
        assertNull(downloader.extractVideoId("not a url"))
    }
}
