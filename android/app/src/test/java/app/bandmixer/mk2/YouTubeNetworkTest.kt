package app.bandmixer.mk2

import app.bandmixer.mk2.separation.YouTubeDownloader
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

class YouTubeNetworkTest {
    @Test fun downloadsPublicShortVideo() = runBlocking {
        assumeTrue(System.getenv("BANDMIXER_YOUTUBE_SMOKE") == "1")
        val directory = File("build/youtube-smoke").apply { mkdirs() }
        val result = YouTubeDownloader().download("https://www.youtube.com/watch?v=jNQXAC9IVRw", directory) { stage, detail, _ ->
            println("$stage: $detail")
        }
        assertTrue(result.audioFile.length() > 1024)
        assertTrue(result.title.isNotBlank())
        println("Downloaded ${result.title}: ${result.audioFile.length()} bytes")
    }
}
