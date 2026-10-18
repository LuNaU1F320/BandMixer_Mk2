package app.bandmixer.mk2.audio

internal data class PlaybackLoopRange(val startFrame: Long, val endFrame: Long) {
    fun position(frame: Long): Long = if (frame < startFrame || frame >= endFrame) startFrame else frame
    fun chunkFrames(frame: Long, maximum: Int): Int = minOf(maximum.toLong(), endFrame - position(frame)).toInt()

    companion object {
        fun fromSeconds(start: Double, end: Double, totalFrames: Long): PlaybackLoopRange? {
            if (!start.isFinite() || !end.isFinite() || start < 0 || end <= start || totalFrames <= 0) return null
            val first = (start * PcmMath.RATE).toLong().coerceIn(0, totalFrames)
            val last = (end * PcmMath.RATE).toLong().coerceIn(0, totalFrames)
            return if (first < last) PlaybackLoopRange(first, last) else null
        }
    }
}
