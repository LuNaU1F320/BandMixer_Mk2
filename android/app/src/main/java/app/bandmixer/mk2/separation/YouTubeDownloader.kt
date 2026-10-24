package app.bandmixer.mk2.separation

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.runInterruptible
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.stream.DeliveryMethod
import org.schabi.newpipe.extractor.stream.StreamInfo
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.EOFException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLDecoder
import javax.net.ssl.SSLException

class YouTubeDownloader {
    companion object {
        private const val USER_AGENT = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"
        @Volatile private var initialized = false
        @Synchronized fun ensureInitialized() {
            if (initialized) return
            NewPipe.init(object : Downloader() {
                override fun execute(request: Request): Response {
                    for (attempt in 0..2) {
                        if (Thread.currentThread().isInterrupted) throw CancellationException("유튜브 요청 취소")
                        val connection = connect(request.url(), fresh = attempt > 0)
                        try {
                            connection.requestMethod = request.httpMethod()
                            request.headers().forEach { (key, values) ->
                                connection.setRequestProperty(key, values.joinToString(if (key.equals("Cookie", true)) "; " else ", "))
                            }
                            connection.setRequestProperty("Accept-Encoding", "identity")
                            request.dataToSend()?.let { data ->
                                connection.doOutput = true
                                connection.outputStream.use { it.write(data) }
                            }
                            val code = connection.responseCode
                            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                            return Response(code, connection.responseMessage ?: "", connection.headerFields.filterKeys { it != null }, body, connection.url.toString())
                        } catch (e: IOException) {
                            if (!isRetryableNetworkError(e) || attempt == 2) {
                                throw networkFailure("정보 요청", request.url(), e)
                            }
                        } finally { connection.disconnect() }
                        Thread.sleep(500L * (attempt + 1))
                    }
                    error("유튜브 요청 재시도 종료")
                }
            })
            initialized = true
        }
        internal fun isRetryableNetworkError(error: IOException): Boolean =
            (error is HttpStatusException && error.status in 500..599) ||
                generateSequence<Throwable>(error) { it.cause }.take(8).any {
                    it is SocketException || it is SocketTimeoutException || it is EOFException ||
                        (it is SSLException && it.message.orEmpty().contains("connection reset", ignoreCase = true))
                }

        private fun networkFailure(stage: String, url: String, error: IOException): IOException {
            val host = URI(url).host.orEmpty()
            val detail = when {
                error is HttpStatusException && error.status == 403 -> "접근이 거부되었습니다. 영상 제한 또는 다운로드 주소 만료 가능성이 있습니다."
                error is HttpStatusException && error.status == 429 -> "요청이 제한되었습니다. 잠시 후 다시 시도해 주세요."
                isRetryableNetworkError(error) -> "연결 끊김 또는 응답 지연이 재시도 후에도 계속됩니다. Wi-Fi와 모바일 데이터를 바꿔 확인해 주세요."
                else -> "네트워크 요청에 실패했습니다."
            }
            return IOException("유튜브 $stage 실패 [$host, ${error.javaClass.simpleName}: ${error.message}]: $detail", error)
        }

        private fun connect(url: String, fresh: Boolean = false): HttpURLConnection {
            require(URI(url).scheme == "https") { "HTTPS 오디오 주소가 아닙니다." }
            return (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000; readTimeout = 20000; instanceFollowRedirects = true
                if (fresh) setRequestProperty("Connection", "close")
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Accept-Encoding", "identity")
            }
        }
    }
    internal class HttpStatusException(val status: Int) : IOException("HTTP $status")

    fun extractVideoId(text: String): String? {
        val trimmed = text.trim()
        if (trimmed.matches(Regex("[A-Za-z0-9_-]{11}"))) return trimmed
        return try {
            val uri = URI(trimmed)
            if (uri.scheme !in listOf("https", "http")) return null
            val host = uri.host?.lowercase() ?: return null
            val id = when (host) {
                "youtu.be", "www.youtu.be" -> uri.path.trim('/').substringBefore('/')
                "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.youtube-nocookie.com" -> {
                    val parts = uri.path.trim('/').split('/')
                    if (parts.firstOrNull() in listOf("shorts", "embed", "live", "v")) parts.getOrNull(1)
                    else uri.rawQuery?.split('&')?.firstOrNull { it.substringBefore('=') == "v" }
                        ?.substringAfter('=')?.let { URLDecoder.decode(it, "UTF-8") }
                }
                else -> null
            }
            id?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{11}")) }
        } catch (_: Exception) { null }
    }
    suspend fun download(videoUrl: String, outputDir: File, onProgress: (String, String, Float?) -> Unit): DownloadResult = withContext(Dispatchers.IO) {
        val id = extractVideoId(videoUrl) ?: throw IllegalArgumentException("올바른 유튜브 영상 링크가 아닙니다.")
        check(outputDir.isDirectory || outputDir.mkdirs())
        val completed = File(outputDir, "completed.json")
        val cached = File(outputDir, "source_audio.download")
        if (completed.isFile && cached.isFile) {
            val metadata = runCatching { com.google.gson.JsonParser.parseString(completed.readText()).asJsonObject }.getOrNull()
            if (metadata != null && metadata["bytes"].asLong == cached.length() && cached.length() > 0) {
                prepareArtwork(id, outputDir)
                return@withContext DownloadResult(cached, metadata["title"].asString)
            }
            completed.delete()
        }
        ensureInitialized()
        onProgress("downloading", "유튜브 음원 정보를 확인하고 있습니다.", null)
        val info = try { runInterruptible { StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=$id") } }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { throw IOException("유튜브 정보 추출 실패 (${e.javaClass.simpleName}): ${e.message}", e) }
        currentCoroutineContext().ensureActive()
        val stream = info.audioStreams.filter { it.isUrl && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
            .maxByOrNull { it.averageBitrate }
            ?: error("다운로드 가능한 오디오 스트림이 없습니다. 라이브 또는 접근 제한 영상인지 확인해 주세요.")
        check(outputDir.isDirectory || outputDir.mkdirs())
        val target = File(outputDir, "source_audio.download")
        try {
            downloadAudio(stream.content, target, onProgress, resumeMetadata = File(outputDir, "partial.json"))
            currentCoroutineContext().ensureActive()
            val title = info.name.ifBlank { "YouTube $id" }
            val metadata = File(outputDir, "completed.json.tmp")
            metadata.writeText(com.google.gson.Gson().toJson(mapOf("title" to title, "bytes" to target.length())))
            check(metadata.renameTo(completed))
            prepareArtwork(id, outputDir, info.thumbnails.lastOrNull()?.url)
            DownloadResult(target, info.name.ifBlank { "YouTube $id" })
        } catch (e: Exception) {
            if (!completed.isFile && !File(outputDir, "partial.json").isFile) target.delete()
            throw e
        }
    }

    internal suspend fun prepareArtwork(id: String, outputDir: File, thumbnail: String? = null) {
        require(id.matches(Regex("[A-Za-z0-9_-]{11}")))
        if (File(outputDir, "cover.jpg").isFile) return
        val cover = File(outputDir, "cover.jpg.tmp")
        try {
            val image = connect(thumbnail ?: "https://i.ytimg.com/vi/$id/hqdefault.jpg")
            try {
                if (image.responseCode == 200 && image.contentType.orEmpty().startsWith("image/")) {
                    image.inputStream.use { input -> cover.outputStream().use { output ->
                        val bytes = ByteArray(16384); var size = 0
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            val n = input.read(bytes); if (n < 0) break
                            size += n; check(size <= 5 * 1024 * 1024); output.write(bytes, 0, n)
                        }
                    } }
                    currentCoroutineContext().ensureActive()
                    if (cover.length() > 0) check(cover.renameTo(File(outputDir, "cover.jpg")))
                }
            } finally { image.disconnect() }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* Artwork failure does not discard completed audio. */ }
        finally { cover.delete() }
    }

    internal suspend fun downloadAudio(
        url: String,
        target: File,
        onProgress: (String, String, Float?) -> Unit,
        resumeMetadata: File? = null,
        openConnection: (String, Boolean) -> HttpURLConnection = { address, fresh -> connect(address, fresh) }
    ) {
        var totalLength = -1L
        var validator: String? = null
        if (resumeMetadata?.isFile == true && target.isFile) {
            runCatching {
                val saved = com.google.gson.JsonParser.parseString(resumeMetadata.readText()).asJsonObject
                val total = saved["total"].asLong; val entity = saved["validator"].asString
                require(total > 0 && target.length() in 1 until total && entity.isNotBlank())
                totalLength = total; validator = entity
            }.onFailure { target.delete(); resumeMetadata.delete() }
        } else target.delete()
        try {
            for (attempt in 0..2) {
                currentCoroutineContext().ensureActive()
                var offset = if (totalLength > 0 && validator != null) target.length() else 0L
                if (offset >= totalLength) offset = 0L
                val connection = openConnection(url, attempt > 0)
                try {
                    connection.readTimeout = 45000
                    connection.setRequestProperty("Referer", "https://www.youtube.com/")
                    if (offset > 0) {
                        connection.setRequestProperty("Range", "bytes=$offset-")
                        connection.setRequestProperty("If-Range", validator!!)
                    }
                    val code = connection.responseCode
                    var responseLength = connection.contentLengthLong
                    if (code == 206 && offset > 0) {
                        val range = Regex("bytes (\\d+)-(\\d+)/(\\d+)").matchEntire(connection.getHeaderField("Content-Range").orEmpty())
                        val start = range?.groupValues?.get(1)?.toLongOrNull()
                        val end = range?.groupValues?.get(2)?.toLongOrNull()
                        val total = range?.groupValues?.get(3)?.toLongOrNull()
                        val responseValidator = connection.getHeaderField(if (validator!!.startsWith("\"")) "ETag" else "Last-Modified")
                        if (start != offset || end == null || total != totalLength || end < offset || end >= totalLength ||
                            (responseValidator != null && responseValidator != validator) ||
                            (responseLength >= 0 && responseLength != end - offset + 1)) {
                            validator = null; target.delete()
                            throw EOFException("서버의 이어받기 범위가 달라 처음부터 다시 받습니다.")
                        }
                        responseLength = end - offset + 1
                    } else if (code == 200) {
                        // Range ignored or entity changed: never append a full response to a partial file.
                        offset = 0
                        totalLength = responseLength
                        validator = connection.getHeaderField("ETag")?.takeIf { it.isNotBlank() && !it.startsWith("W/") }
                            ?: connection.getHeaderField("Last-Modified")?.takeIf { it.isNotBlank() }
                    } else if (code == 416 && offset > 0) {
                        validator = null; target.delete()
                        throw EOFException("서버에서 이어받기를 거부해 처음부터 다시 받습니다.")
                    } else throw HttpStatusException(code)
                    if (resumeMetadata != null && totalLength > 0 && validator != null) {
                        val temp = File(resumeMetadata.parentFile, "${resumeMetadata.name}.tmp")
                        java.io.FileOutputStream(temp).use { file ->
                            file.write(com.google.gson.Gson().toJson(mapOf("total" to totalLength, "validator" to validator)).toByteArray())
                            file.fd.sync()
                        }
                        java.nio.file.Files.move(temp.toPath(), resumeMetadata.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE, java.nio.file.StandardCopyOption.REPLACE_EXISTING)
                    }
                    val type = connection.contentType.orEmpty().lowercase()
                    check(!type.contains("text/") && !type.contains("json")) { "음원 대신 오류 응답을 받았습니다: $type" }
                    var downloaded = offset
                    var lastReport = 0L
                    connection.inputStream.use { input -> FileOutputStream(target, offset > 0).buffered(65536).use { output ->
                        val bytes = ByteArray(65536)
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            val count = input.read(bytes)
                            if (count < 0) break
                            output.write(bytes, 0, count); downloaded += count
                            if (System.nanoTime() - lastReport > 200_000_000L) {
                                onProgress("downloading", "음원 다운로드: ${downloaded / 1024} KB", if (totalLength > 0) downloaded.toFloat() / totalLength else null)
                                lastReport = System.nanoTime()
                            }
                            if (responseLength >= 0 && downloaded - offset >= responseLength) break
                        }
                    } }
                    if (downloaded <= 0 || (totalLength >= 0 && downloaded != totalLength)) {
                        throw EOFException("음원 수신 불완전: $downloaded / $totalLength bytes")
                    }
                    resumeMetadata?.delete()
                    return
                } catch (e: IOException) {
                    currentCoroutineContext().ensureActive()
                    if (!isRetryableNetworkError(e) || attempt == 2) throw networkFailure("음원 다운로드", url, e)
                } finally { connection.disconnect() }
                val canResume = validator != null && totalLength > 0 && target.length() in 1 until totalLength
                if (!canResume) target.delete()
                onProgress("downloading", if (canResume) "연결이 끊겨 받은 위치부터 이어받습니다 (${attempt + 2}/3)."
                    else "연결이 끊겨 음원을 다시 받습니다 (${attempt + 2}/3).", null)
                delay(500L * (attempt + 1))
            }
        } catch (e: Exception) {
            val canResume = resumeMetadata != null && resumeMetadata.isFile && validator != null && totalLength > 0 && target.length() in 1 until totalLength
            if (!canResume) { target.delete(); resumeMetadata?.delete() }
            throw e
        }
    }
    data class DownloadResult(val audioFile: File, val title: String)
}
