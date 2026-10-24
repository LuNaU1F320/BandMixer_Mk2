package app.bandmixer.mk2.library

import com.google.gson.annotations.SerializedName

data class Settings(
    @SerializedName("gains") var gains: FloatArray = floatArrayOf(1f, 1f, 1f, 1f),
    @SerializedName("muted") var muted: BooleanArray = booleanArrayOf(false, false, false, false),
    @SerializedName("speed") var speed: Float = 1.0f,
    @SerializedName("looping") var looping: Boolean = false,
    @SerializedName("bpm") var bpm: Float? = null
)

data class Track(
    @SerializedName("id") val id: String,
    @SerializedName("title") var title: String,
    @SerializedName("stems") val stems: List<String?>,
    @SerializedName("fourthLabel") var fourthLabel: String = "other",
    @SerializedName("cover") var cover: String? = null,
    @SerializedName("duration") var duration: Double = 0.0,
    @SerializedName("settings") var settings: Settings = Settings(),
    @SerializedName("sourceFrames") val sourceFrames: Long? = null,
    @SerializedName("aac") val aac: List<AacAlignment>? = null
)

data class AacAlignment(val delayFrames: Int, val paddingFrames: Int, val sourceFrames: Long)

data class YouTubeQueueItem(val id: String, val url: String, var title: String = url,
    var state: String = "waiting", var detail: String = "")
data class YouTubeQueueSnapshot(val items: List<YouTubeQueueItem> = emptyList(),
    val paused: Boolean = false, val canAdd: Boolean = true)

data class JobStatus(
    @SerializedName("active") var active: Boolean = false,
    @SerializedName("stage") var stage: String = "",
    @SerializedName("detail") var detail: String = "",
    @SerializedName("progress") var progress: Float? = null,
    @SerializedName("queue") val queue: YouTubeQueueSnapshot? = null
)

data class LibraryData(
    @SerializedName("tracks") val tracks: MutableList<Track> = mutableListOf(),
    @SerializedName("selectedId") var selectedId: String? = null,
    @SerializedName("masterVolume") var masterVolume: Float = 1.0f
)

data class ViewState(
    @SerializedName("tracks") val tracks: List<Track>,
    @SerializedName("selectedId") val selectedId: String?,
    @SerializedName("coverPath") val coverPath: String?,
    @SerializedName("masterVolume") val masterVolume: Float,
    @SerializedName("job") val job: JobStatus,
    @SerializedName("root") val root: String
)

data class PlaybackState(
    @SerializedName("position") val position: Double,
    @SerializedName("duration") val duration: Double,
    @SerializedName("speed") val speed: Float,
    @SerializedName("playing") val playing: Boolean,
    @SerializedName("looping") val looping: Boolean,
    @SerializedName("counting") val counting: Boolean,
    @SerializedName("error") val error: String? = null,
    @SerializedName("ready") val ready: Boolean = false
)

