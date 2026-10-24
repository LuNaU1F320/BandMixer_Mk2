package app.bandmixer.mk2.library

import android.content.Context
import android.util.AtomicFile
import app.bandmixer.mk2.audio.PcmMath
import com.google.gson.Gson
import java.io.File

/** One in-process owner; every mutation saves a complete atomic snapshot before publication. */
class TrackManager private constructor(context: Context) {
    companion object {
        @Volatile private var instance: TrackManager? = null
        fun get(context: Context): TrackManager = instance ?: synchronized(this) {
            instance ?: TrackManager(context.applicationContext).also { instance = it }
        }
    }
    private val gson = Gson()
    val rootDir = File(context.filesDir, "library").apply { check(isDirectory || mkdirs()) }
    private val libraryFile = AtomicFile(File(rootDir, "library.json"))
    private var libraryData = if (libraryFile.baseFile.exists() || File(rootDir, "library.json.bak").exists()) {
        libraryFile.openRead().bufferedReader(Charsets.UTF_8).use {
            gson.fromJson(it, LibraryData::class.java) ?: error("라이브러리 정보를 읽을 수 없습니다.")
        }
    } else LibraryData()

    private fun snapshot(): LibraryData = gson.fromJson(gson.toJson(libraryData), LibraryData::class.java)
    private fun commit(next: LibraryData) {
        val stream = libraryFile.startWrite()
        try {
            stream.write(gson.toJson(next).toByteArray(Charsets.UTF_8))
            libraryFile.finishWrite(stream)
        } catch (e: Exception) {
            libraryFile.failWrite(stream)
            throw e
        }
        libraryData = next
    }
    @Synchronized fun getLibrary(): LibraryData = snapshot()
    @Synchronized fun getTrack(id: String): Track? = snapshot().tracks.find { it.id == id }
    @Synchronized fun getSelectedTrack(): Track? { return libraryData.selectedId?.let { getTrack(it) } }
    @Synchronized fun setSelectedId(id: String?) {
        require(id == null || libraryData.tracks.any { it.id == id })
        commit(snapshot().apply { selectedId = id })
    }
    @Synchronized fun setMasterVolume(volume: Float) {
        require(volume.isFinite())
        commit(snapshot().apply { masterVolume = volume.coerceIn(0f, 1f) })
    }
    @Synchronized private fun update(id: String, edit: (Track) -> Unit): Boolean {
        val next = snapshot()
        val track = next.tracks.find { it.id == id } ?: return false
        edit(track); commit(next); return true
    }
    @Synchronized fun updateSettings(id: String, settings: Settings): Boolean {
        require(settings.gains.size == 4 && settings.muted.size == 4 && settings.gains.all { it.isFinite() && it >= 0 } && settings.speed.isFinite())
        return update(id) { it.settings = settings.copy(gains = settings.gains.map { gain -> gain.coerceIn(0f, 1f) }.toFloatArray()) }
    }
    @Synchronized fun updateTitle(id: String, title: String): Boolean {
        require(title.isNotBlank())
        return update(id) { it.title = title.trim() }
    }
    @Synchronized fun updateFourthLabel(id: String, label: String): Boolean = update(id) { it.fourthLabel = label.trim() }

    @Synchronized fun addTrack(title: String, duration: Double, files: List<File>, trackId: String,
        sourceFrames: Long? = null, aac: List<AacAlignment>? = null): Track {
        getTrack(trackId)?.let { return it }
        require(files.size == 4 && files.all { it.isFile && it.length() > 42 })
        val paths = files.map { relative(it) }
        val cover = File(rootDir, "$trackId/cover.jpg")
        val track = Track(trackId, title, paths, cover = if (cover.isFile) relative(cover) else null,
            duration = duration, sourceFrames = sourceFrames, aac = aac)
        commit(snapshot().apply { tracks.add(track); selectedId = trackId })
        return track
    }
    @Synchronized fun updateCover(id: String, file: File): Boolean = update(id) { it.cover = relative(file) }
    @Synchronized fun replaceStems(id: String, files: List<File>): Boolean {
        require(files.size == 4 && files.all { it.isFile && it.length() > 42 })
        val next = snapshot()
        val index = next.tracks.indexOfFirst { it.id == id }
        if (index < 0) return false
        next.tracks[index] = next.tracks[index].copy(stems = files.map { relative(it) })
        commit(next)
        return true
    }
    @Synchronized fun deleteTrack(id: String): Boolean {
        if (getTrack(id) == null) return false
        val directory = resolve(id)
        require(directory.parentFile == rootDir.canonicalFile)
        commit(snapshot().apply {
            tracks.removeAll { it.id == id }
            if (selectedId == id) selectedId = tracks.firstOrNull()?.id
        })
        directory.deleteRecursively()
        return true
    }
    @Synchronized fun getStemFile(trackId: String, stemName: String): File {
        val index = PcmMath.STEMS.indexOf(stemName)
        require(index >= 0)
        val path = libraryData.tracks.find { it.id == trackId }?.stems?.getOrNull(index)
        if (path != null) resolve(path).let { if (it.isFile) return it }
        val flac = resolve("$trackId/$stemName.flac")
        return if (flac.isFile) flac else resolve("$trackId/$stemName.wav")
    }
    fun resolve(path: String): File = File(rootDir, path).canonicalFile.also {
        require(it.toPath().startsWith(rootDir.canonicalFile.toPath()) && it != rootDir.canonicalFile)
    }
    private fun relative(file: File): String {
        val result = file.canonicalFile.relativeTo(rootDir.canonicalFile).invariantSeparatorsPath
        resolve(result)
        return result
    }
}
