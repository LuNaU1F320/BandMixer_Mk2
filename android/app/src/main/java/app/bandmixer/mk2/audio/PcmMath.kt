package app.bandmixer.mk2.audio

import java.io.File
import kotlin.math.min

object PcmMath {
    const val RATE = 44100
    const val FRAME_BYTES = 4
    val STEMS = listOf("vocals", "drums", "bass", "other")
    // SCNet emits drums/bass/other/vocals; the mixer shows vocals/drums/bass/other.
    val MODEL_ROWS = intArrayOf(3, 0, 1, 2)
    const val SEGMENT = 343980
    const val STRIDE = SEGMENT * 9 / 10

    fun title(displayName: String): String = File(displayName).name.let {
        val dot = it.lastIndexOf('.')
        (if (dot > 0) it.substring(0, dot) else it).ifBlank { "알 수 없는 곡" }
    }

    fun tensorIndex(stem: Int, channel: Int, frame: Int): Int =
        (MODEL_ROWS[stem] * 2 + channel) * SEGMENT + frame

    fun weight(frame: Int): Float {
        val overlap = SEGMENT - STRIDE
        // Positive endpoints preserve the beginning and end of the recording.
        return min(1f, min((frame + 1f) / overlap, (SEGMENT - frame).toFloat() / overlap))
    }

    fun quantize(sample: Float): Short =
        if (sample.isFinite()) (sample * 32768f).toInt().coerceIn(-32768, 32767).toShort() else 0
}
