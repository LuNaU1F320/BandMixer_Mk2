package app.bandmixer.mk2

import app.bandmixer.mk2.separation.YouTubeDownloader
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URL
import java.nio.file.Files
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException

class YouTubeRecoveryTest {
    private val address = "https://audio.example.test/file?secret=not-for-display"
    private class Connection(
        val body: InputStream = ByteArrayInputStream(byteArrayOf(4, 5, 6)),
        val status: Int = 200,
        val size: Long = 3,
        val headers: Map<String, String> = emptyMap()
    ) : HttpURLConnection(URL("https://audio.example.test/file")) {
        var closed = false
        override fun connect() {}
        override fun disconnect() { closed = true }
        override fun usingProxy() = false
        override fun getResponseCode() = status
        override fun getContentType() = "audio/mp4"
        override fun getContentLengthLong() = size
        override fun getInputStream() = body
        override fun getHeaderField(name: String) = headers[name]
    }
    private fun withTarget(block: (File) -> Unit) {
        val directory = Files.createTempDirectory("youtube-recovery").toFile()
        try { block(File(directory, "audio.download")) }
        finally { directory.deleteRecursively() }
    }
    @Test fun resetAfterPartialWriteRestartsWithoutAppendingCorruptBytes() = withTarget { target -> runBlocking {
        val broken = object : InputStream() {
            var count = 0
            override fun read(): Int {
                if (count++ < 2) return 9
                throw SocketException("Connection reset")
            }
        }
        val connections = listOf(Connection(broken), Connection())
        val freshFlags = mutableListOf<Boolean>()
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, fresh ->
            freshFlags += fresh
            connections[freshFlags.lastIndex]
        }
        assertArrayEquals(byteArrayOf(4, 5, 6), target.readBytes())
        assertEquals(listOf(false, true), freshFlags)
        assertTrue(connections.all { it.closed })
    } }
    @Test fun persistentResetStopsAtThreeAttemptsAndRemovesPartialFile() = withTarget { target -> runBlocking {
        var attempts = 0
        try {
            YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ ->
                attempts++
                Connection(object : InputStream() { override fun read(): Int = throw SocketException("Connection reset") })
            }
            fail("expected connection failure")
        } catch (e: java.io.IOException) {
            assertTrue(e.message.orEmpty().contains("음원 다운로드"))
            assertTrue(e.message.orEmpty().contains("audio.example.test"))
            assertFalse(e.message.orEmpty().contains("secret="))
        }
        assertEquals(3, attempts)
        assertFalse(target.exists())
    } }
    @Test fun forbiddenResponseIsNotRetried() = withTarget { target -> runBlocking {
        var attempts = 0
        try {
            YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ ->
                attempts++; Connection(status = 403)
            }
            fail("expected HTTP failure")
        } catch (e: java.io.IOException) { assertTrue(e.message.orEmpty().contains("HTTP 403")) }
        assertEquals(1, attempts)
        assertFalse(target.exists())
    } }
    @Test fun timeoutRetriesWithLongerReadWaitAndClosesBothConnections() = withTarget { target -> runBlocking {
        val connections = listOf(
            Connection(object : InputStream() { override fun read(): Int = throw SocketTimeoutException("Read timed out") }),
            Connection()
        )
        var attempts = 0
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ -> connections[attempts++] }
        assertEquals(2, attempts)
        assertTrue(connections.all { it.closed && it.readTimeout == 45000 })
        assertArrayEquals(byteArrayOf(4, 5, 6), target.readBytes())
    } }
    @Test fun truncatedResponseRetriesAndCancellationDoesNotRetry() = withTarget { target -> runBlocking {
        var attempts = 0
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ ->
            attempts++; Connection(size = if (attempts == 1) 5 else 3)
        }
        assertEquals(2, attempts)
        attempts = 0
        try {
            YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ ->
                attempts++
                Connection(object : InputStream() { override fun read(): Int = throw CancellationException("cancel") })
            }
            fail("expected cancellation")
        } catch (_: CancellationException) { }
        assertEquals(1, attempts)
        assertFalse(target.exists())
    } }
    @Test fun tlsResetIsTransientButCertificateErrorIsNot() {
        assertTrue(YouTubeDownloader.isRetryableNetworkError(SSLException("Connection reset by peer")))
        assertFalse(YouTubeDownloader.isRetryableNetworkError(SSLHandshakeException("certificate invalid")))
    }

    private fun partialBody() = object : InputStream() {
        var count = 0
        override fun read(): Int = if (count++ < 2) count else throw SocketException("Connection reset")
    }
    @Test fun verifiedRangeResumesAfterTheBytesAlreadyWritten() = withTarget { target -> runBlocking {
        val first = Connection(partialBody(), size = 6, headers = mapOf("ETag" to "\"v1\""))
        val second = Connection(ByteArrayInputStream(byteArrayOf(3, 4, 5, 6)), 206, 4,
            mapOf("Content-Range" to "bytes 2-5/6"))
        val connections = listOf(first, second)
        var attempts = 0
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ -> connections[attempts++] }
        assertEquals("bytes=2-", second.getRequestProperty("Range"))
        assertEquals("\"v1\"", second.getRequestProperty("If-Range"))
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5, 6), target.readBytes())
        assertTrue(connections.all { it.closed })
    } }
    @Test fun verifiedPartialSurvivesCancellationAndResumesOnNextInvocation() = withTarget { target -> runBlocking {
        val metadata = File(target.parentFile, "partial.json")
        var firstRead = true
        val body = object : InputStream() {
            override fun read(): Int = error("bulk only")
            override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
                if (!firstRead) throw CancellationException("system interruption")
                firstRead = false; bytes[offset] = 1; bytes[offset + 1] = 2; return 2
            }
        }
        try {
            YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }, metadata) { _, _ ->
                Connection(body, size = 6, headers = mapOf("ETag" to "\"v1\""))
            }
            fail("expected cancellation")
        } catch (_: CancellationException) { }
        assertTrue(metadata.isFile); assertArrayEquals(byteArrayOf(1, 2), target.readBytes())
        val second = Connection(ByteArrayInputStream(byteArrayOf(3, 4, 5, 6)), 206, 4,
            mapOf("Content-Range" to "bytes 2-5/6", "ETag" to "\"v1\""))
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }, metadata) { _, _ -> second }
        assertEquals("bytes=2-", second.getRequestProperty("Range"))
        assertEquals("\"v1\"", second.getRequestProperty("If-Range"))
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5, 6), target.readBytes()); assertFalse(metadata.exists())
    } }
    @Test fun completedDownloadAndCoverBypassNetworkExtraction() = withTarget { target -> runBlocking {
        val dir = requireNotNull(target.parentFile)
        File(dir, "source_audio.download").writeBytes(byteArrayOf(1, 2, 3))
        File(dir, "cover.jpg").writeBytes(byteArrayOf(4))
        File(dir, "completed.json").writeText("""{"title":"cached title","bytes":3}""")
        val result = YouTubeDownloader().download("jNQXAC9IVRw", dir) { _, _, _ -> fail("cached source should not extract/download again") }
        assertEquals("cached title", result.title); assertEquals(3, result.audioFile.length().toInt())
    } }
    @Test fun fullResponseToRangeRequestReplacesRatherThanAppends() = withTarget { target -> runBlocking {
        val connections = listOf(
            Connection(partialBody(), size = 6, headers = mapOf("ETag" to "\"v1\"")),
            Connection(ByteArrayInputStream(byteArrayOf(6, 5, 4)), headers = mapOf("ETag" to "\"v2\""))
        )
        var attempts = 0
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ -> connections[attempts++] }
        assertArrayEquals(byteArrayOf(6, 5, 4), target.readBytes())
    } }
    @Test fun changedValidatorOnPartialResponseRestartsSafely() = withTarget { target -> runBlocking {
        val connections = listOf(
            Connection(partialBody(), size = 6, headers = mapOf("ETag" to "\"v1\"")),
            Connection(ByteArrayInputStream(byteArrayOf(9, 9, 9, 9)), 206, 4,
                mapOf("Content-Range" to "bytes 2-5/6", "ETag" to "\"v2\"")),
            Connection()
        )
        var attempts = 0
        YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ -> connections[attempts++] }
        assertEquals(3, attempts)
        assertNull(connections[2].getRequestProperty("Range"))
        assertArrayEquals(byteArrayOf(4, 5, 6), target.readBytes())
    } }
    @Test fun invalidRangeAndRejectedRangeRestartSafely() = withTarget { target -> runBlocking {
        for (status in listOf(206, 416)) {
            val connections = listOf(
                Connection(partialBody(), size = 6, headers = mapOf("ETag" to "\"v1\"")),
                Connection(status = status, headers = mapOf("Content-Range" to "bytes 1-5/6")),
                Connection()
            )
            var attempts = 0
            YouTubeDownloader().downloadAudio(address, target, { _, _, _ -> }) { _, _ -> connections[attempts++] }
            assertEquals(3, attempts)
            assertNull(connections[2].getRequestProperty("Range"))
            assertArrayEquals(byteArrayOf(4, 5, 6), target.readBytes())
        }
    } }
}
