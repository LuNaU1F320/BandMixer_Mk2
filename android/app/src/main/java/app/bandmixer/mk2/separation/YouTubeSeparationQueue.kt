package app.bandmixer.mk2.separation

import app.bandmixer.mk2.library.YouTubeQueueItem
import app.bandmixer.mk2.library.YouTubeQueueSnapshot
import com.google.gson.Gson
import java.io.File
import java.util.UUID

/** Access only from the service's command coroutine. Snapshots never share mutable entries. */
class YouTubeSeparationQueue(private val file: File) {
    private val gson = Gson()
    private val items = mutableListOf<YouTubeQueueItem>()
    var paused = false
        private set
    private var lastSaved = YouTubeQueueSnapshot()
    fun snapshot(canAdd: Boolean = true) = YouTubeQueueSnapshot(items.map { it.copy() }, paused, canAdd)
    fun restore(completed: Set<String>) {
        if (!file.isFile) return
        val saved = gson.fromJson(file.readText(), YouTubeQueueSnapshot::class.java)
        items.clear()
        items += saved.items.filter { it.state != "complete" && it.id !in completed }.map {
            require(runCatching { UUID.fromString(it.id).toString() == it.id }.getOrDefault(false))
            require(YouTubeDownloader().extractVideoId(it.url) != null)
            require(it.state in listOf("waiting", "running", "failed", "cancelled"))
            if (it.state == "running") it.copy(state = "cancelled", detail = "이전 작업이 중단됐습니다.") else it.copy()
        }
        paused = true
        save()
    }
    fun append(urls: List<String>) {
        require(urls.isNotEmpty()) { "유튜브 링크를 입력하세요." }
        val downloader = YouTubeDownloader()
        val normalized = urls.map { "https://www.youtube.com/watch?v=${requireNotNull(downloader.extractVideoId(it)) { "올바른 유튜브 영상 링크가 아닙니다: $it" }}" }
        if (items.none { it.state in listOf("waiting", "running") }) {
            items.removeAll { it.state == "complete" }; paused = false
        }
        items += normalized.map { YouTubeQueueItem(UUID.randomUUID().toString(), it) }
        save()
    }
    fun takeNext(): YouTubeQueueItem? {
        if (paused || items.any { it.state == "running" }) return null
        val item = items.firstOrNull { it.state == "waiting" } ?: return null
        item.state = "running"; save(); return item.copy()
    }
    fun finish(id: String, state: String, detail: String, title: String? = null) {
        require(state in listOf("complete", "failed", "cancelled"))
        items.firstOrNull { it.id == id && it.state == "running" }?.let {
            it.state = state; it.detail = detail; if (title != null) it.title = title; save()
        }
    }
    fun remove(id: String): YouTubeQueueItem? {
        val item = items.firstOrNull { it.id == id && it.state in listOf("waiting", "failed", "cancelled") } ?: return null
        items.remove(item); save(); return item.copy()
    }
    fun retry(id: String) {
        val item = items.firstOrNull { it.id == id && it.state in listOf("failed", "cancelled") } ?: return
        items.remove(item); items.add(0, item.copy(state = "waiting", detail = "")); paused = false; save()
    }
    fun pause() { paused = true; save() }
    fun resume() { paused = false; save() }
    private fun save() {
        try {
            file.parentFile?.mkdirs()
            val temp = File(file.parentFile, "${file.name}.tmp")
            java.io.FileOutputStream(temp).use { it.write(gson.toJson(snapshot()).toByteArray()); it.fd.sync() }
            java.nio.file.Files.move(temp.toPath(), file.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE, java.nio.file.StandardCopyOption.REPLACE_EXISTING)
            lastSaved = snapshot()
        } catch (e: Exception) {
            items.clear(); items += lastSaved.items.map { it.copy() }; paused = lastSaved.paused
            throw e
        }
    }
}
