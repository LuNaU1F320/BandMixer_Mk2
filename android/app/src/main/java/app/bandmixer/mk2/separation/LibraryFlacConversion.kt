package app.bandmixer.mk2.separation

import android.content.Context
import app.bandmixer.mk2.audio.AudioPcm
import app.bandmixer.mk2.audio.FlacEncoder
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.library.TrackManager
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.util.UUID

object LibraryFlacConversion {
    suspend fun convert(context: Context, id: String, progress: (String, String, Float?) -> Unit) {
        val store = TrackManager.get(context)
        requireNotNull(store.getTrack(id)) { "곡이 없습니다." }
        val originals = PcmMath.STEMS.map { store.getStemFile(id, it) }
        if (originals.all { it.extension.equals("flac", true) }) return
        require(originals.all { it.extension.lowercase() in listOf("wav", "flac") }) { "WAV 곡만 FLAC으로 변환할 수 있습니다." }
        require(originals.all { it.isFile }) { "파트 파일이 없습니다." }
        val token = UUID.randomUUID().toString()
        val work = File(context.cacheDir, "convert-$token").apply { check(mkdirs()) }
        val created = mutableListOf<File>()
        var committed = false
        try {
            val results = originals.mapIndexed { index, original ->
                currentCoroutineContext().ensureActive()
                if (original.extension.equals("flac", true)) original else {
                    progress("converting", "FLAC 변환 중: ${PcmMath.STEMS[index]}", index / 4f)
                    val pcm = File(work, "source.pcm")
                    val frames = AudioPcm.decode(original, pcm)
                    val target = File(original.parentFile, "${PcmMath.STEMS[index]}-$token.flac")
                    created.add(target)
                    FlacEncoder.encode(pcm, target)
                    FlacEncoder.validateFormat(target, frames)
                    pcm.delete()
                    target
                }
            }
            currentCoroutineContext().ensureActive()
            check(store.replaceStems(id, results)) { "변환 중 곡이 삭제되었습니다." }
            committed = true
            originals.filter { it !in results }.forEach { it.delete() }
        } finally {
            if (!committed) created.forEach { it.delete() }
            work.deleteRecursively()
        }
    }
}
