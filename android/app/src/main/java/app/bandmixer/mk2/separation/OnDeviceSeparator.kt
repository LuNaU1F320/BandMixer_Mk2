package app.bandmixer.mk2.separation

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import app.bandmixer.mk2.audio.AudioPcm
import app.bandmixer.mk2.audio.AacEncoder
import app.bandmixer.mk2.library.AacAlignment
import kotlinx.coroutines.*
import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.audio.StemOverlapAdd
import app.bandmixer.mk2.audio.ScnetSpectrum
import com.google.gson.JsonParser
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest

class OnDeviceSeparator(private val context: Context,
    private val resumeRoot: File = File(context.noBackupFilesDir, "separation-resume")) {
    data class Result(val files: List<File>, val frames: Long, val timingsMs: Map<String, Long>, val aac: List<AacAlignment>)

    suspend fun separate(sourceFile: File, outputDir: File,
        onProgress: (String, String, Float?) -> Unit): Result = separate(sourceFile, outputDir, java.util.UUID.randomUUID().toString(), onProgress)

    suspend fun separate(sourceFile: File, outputDir: File, owner: String,
        onProgress: (String, String, Float?) -> Unit): Result = separateCore(sourceFile, outputDir, owner, true, onProgress)

    internal suspend fun separatePcm(sourceFile: File, outputDir: File, owner: String,
        onProgress: (String, String, Float?) -> Unit): Result = separateCore(sourceFile, outputDir, owner, false, onProgress)

    private suspend fun separateCore(sourceFile: File, outputDir: File, owner: String, encodeAac: Boolean,
        onProgress: (String, String, Float?) -> Unit): Result = coroutineScope {
        check(outputDir.isDirectory || outputDir.mkdirs())
        val work = File(outputDir, ".separating").apply { check(mkdirs()) }
        val cancel = currentCoroutineContext()
        val completed = mutableListOf<File>()
        val timings = linkedMapOf<String, Long>()
        val started = System.nanoTime()
        val runOptions = OrtSession.RunOptions()
        val terminate = launch(Dispatchers.IO, start = CoroutineStart.UNDISPATCHED) {
            try { awaitCancellation() } finally { runOptions.setTerminate(true) }
        }
        var inferenceNanos = 0L
        var synthesisNanos = 0L
        var preparationNanos = 0L
        try {
            onProgress("loading", "SCNet 경량 4파트 모델을 확인하고 있습니다.", null)
            val metadata = context.assets.open("models/model.json").bufferedReader().use { JsonParser.parseReader(it).asJsonObject }
            val filename = metadata["file"].asString
            val model = File(context.filesDir, "models/$filename").apply { parentFile!!.mkdirs() }
            val expectedHash = metadata["sha256"].asString
            fun hash(file: File): String {
                val digest = MessageDigest.getInstance("SHA-256")
                file.inputStream().use { input ->
                    val bytes = ByteArray(65536)
                    while (true) { cancel.ensureActive(); val n = input.read(bytes); if (n < 0) break; digest.update(bytes, 0, n) }
                }
                return digest.digest().joinToString("") { "%02x".format(it) }
            }
            if (!model.isFile || hash(model) != expectedHash) {
                val temporary = File(model.parentFile, "$filename.tmp")
                try {
                    context.assets.open("models/$filename").use { input -> temporary.outputStream().use { output ->
                        val bytes = ByteArray(65536)
                        while (true) { cancel.ensureActive(); val n = input.read(bytes); if (n < 0) break; output.write(bytes, 0, n) }
                    } }
                    check(hash(temporary) == expectedHash) { "분리 모델 해시 검증에 실패했습니다." }
                    check(temporary.renameTo(model)) { "분리 모델을 저장하지 못했습니다." }
                } finally { temporary.delete() }
            }
            // Remove only the obsolete, app-owned model cache after the replacement is verified.
            File(context.filesDir, "models/htdemucs_fp16weights.onnx").delete()
            onProgress("decoding", "원곡을 44.1kHz 스테레오로 준비하고 있습니다.", null)
            val source = File(work, "source.pcm")
            timings["modelCheckMs"] = (System.nanoTime() - started) / 1_000_000
            val decodeStarted = System.nanoTime()
            val frames = AudioPcm.decode(sourceFile, source)
            timings["decodeMs"] = (System.nanoTime() - decodeStarted) / 1_000_000
            val resume = SeparationResumeCache(resumeRoot)
            var offset = resume.prepare(source, context.assets.open("models/model.json").use { it.readBytes() }, owner) { cancel.ensureActive() }
            val stemPcm = resume.pcm
            val outputs = stemPcm.map { java.io.FileOutputStream(it, true) }
            if (offset > 0) onProgress("resuming", "이전 작업에서 이어서 음원을 분리합니다.", 0.1f + 0.7f * offset / frames)
            try {
                OrtSession.SessionOptions().use { options ->
                    val protection = SeparationDiagnostics.protectsMemory(context)
                    options.setIntraOpNumThreads(if (protection) 2 else 4); options.setInterOpNumThreads(1)
                    if (protection) {
                        options.setCPUArenaAllocator(false); options.setMemoryPatternOptimization(false)
                        options.addConfigEntry("session.intra_op.allow_spinning", "0")
                        options.addConfigEntry("session.inter_op.allow_spinning", "0")
                    }
                    val env = OrtEnvironment.getEnvironment()
                    val sessionStarted = System.nanoTime()
                    env.createSession(model.absolutePath, options).use { session ->
                        timings["sessionMs"] = (System.nanoTime() - sessionStarted) / 1_000_000
                        val shape = (session.inputInfo["mix_spec"]?.info as? ai.onnxruntime.TensorInfo)?.shape
                        require(shape?.contentEquals(longArrayOf(1, 4, ScnetSpectrum.BINS.toLong(), ScnetSpectrum.FRAMES.toLong())) == true) { "분리 모델 입력 규격이 다릅니다." }
                        val n = PcmMath.SEGMENT
                        var synthesis = StemOverlapAdd()
                        var recoveringOverlap = offset > 0 && offset < frames && !resume.restore(synthesis)
                        if (recoveringOverlap) synthesis = StemOverlapAdd()
                        val spectral = ScnetSpectrum()
                        val input = FloatArray(2 * n)
                        val inputBuffer = ByteBuffer.allocateDirect(ScnetSpectrum.INPUT_FLOATS * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
                        val outputBuffer = ByteBuffer.allocateDirect(ScnetSpectrum.OUTPUT_FLOATS * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
                        val pcmBytes = ByteArray(n * 4)
                        val pcm = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                        val writeBuffer = ByteBuffer.allocate(PcmMath.STRIDE * 4).order(ByteOrder.LITTLE_ENDIAN)
                        val outputShape = (session.outputInfo["stems_spec"]?.info as? ai.onnxruntime.TensorInfo)?.shape
                        require(outputShape?.contentEquals(longArrayOf(1, 4, 4, ScnetSpectrum.BINS.toLong(), ScnetSpectrum.FRAMES.toLong())) == true) { "분리 모델 출력 규격이 다릅니다." }
                        OnnxTensor.createTensor(env, inputBuffer, longArrayOf(1, 4, ScnetSpectrum.BINS.toLong(), ScnetSpectrum.FRAMES.toLong())).use { inputTensor ->
                            OnnxTensor.createTensor(env, outputBuffer, longArrayOf(1, 4, 4, ScnetSpectrum.BINS.toLong(), ScnetSpectrum.FRAMES.toLong())).use { outputTensor ->
                                val feeds = mapOf("mix_spec" to inputTensor)
                                val pinnedOutputs = mapOf("stems_spec" to outputTensor)
                                RandomAccessFile(source, "r").use { reader ->
                                    if (recoveringOverlap) offset -= PcmMath.STRIDE
                                    while (offset < frames) {
                                        cancel.ensureActive()
                                        val length = minOf(n.toLong(), frames - offset).toInt()
                                        val preparationStarted = System.nanoTime()
                                        java.util.Arrays.fill(input, length, n, 0f)
                                        java.util.Arrays.fill(input, n + length, 2 * n, 0f)
                                        reader.seek(offset * 4); reader.readFully(pcmBytes, 0, length * 4)
                                        pcm.position(0)
                                        for (i in 0 until length) { input[i] = pcm.get() / 32768f; input[n + i] = pcm.get() / 32768f }
                                        val normalization = spectral.forward(input, inputBuffer)
                                        preparationNanos += System.nanoTime() - preparationStarted
                                        val inferenceStarted = System.nanoTime()
                                        if (normalization.std != 0f || normalization.mean != 0f) {
                                            session.run(feeds, emptySet(), pinnedOutputs, runOptions).use { }
                                        }
                                        inferenceNanos += System.nanoTime() - inferenceStarted
                                        cancel.ensureActive()
                                        val synthesisStarted = System.nanoTime()
                                        synthesis.add(spectral.inverse(outputBuffer, normalization), length)
                                        val count = minOf(PcmMath.STRIDE, length)
                                        val hashes = mutableListOf<String>()
                                        if (!recoveringOverlap) for (stem in 0..3) {
                                            synthesis.write(stem, count, writeBuffer)
                                            outputs[stem].write(writeBuffer.array(), 0, count * 4)
                                            outputs[stem].fd.sync()
                                            hashes += SeparationResumeCache.hash(writeBuffer.array(), count * 4)
                                        }
                                        synthesis.advance(count)
                                        if (!recoveringOverlap) resume.commit(offset + count, count, hashes, synthesis)
                                        recoveringOverlap = false
                                        synthesisNanos += System.nanoTime() - synthesisStarted
                                        offset += count
                                        onProgress("separating", "SCNet 4파트 분리 중 (${offset * 100 / frames}%)", 0.1f + 0.7f * offset / frames)
                                    }
                                }
                            }
                        }
                    }
                }
            } finally { outputs.forEach { it.close() } }
            timings["inputPreparationMs"] = preparationNanos / 1_000_000
            timings["inferenceMs"] = inferenceNanos / 1_000_000
            timings["synthesisMs"] = synthesisNanos / 1_000_000
            if (!encodeAac) return@coroutineScope Result(stemPcm, frames, timings.toMap(), emptyList())
            val encodingStarted = System.nanoTime()
            val alignments = mutableListOf<AacAlignment>()
            val verification = File(work, "verify.pcm")
            for (i in 0..3) {
                cancel.ensureActive()
                val target = File(outputDir, "${PcmMath.STEMS[i]}.m4a")
                check(!target.exists()) { "동일한 파트 파일이 이미 존재합니다." }
                completed.add(target)
                onProgress("writing", "음원 저장 중", 0.8f + i * 0.05f)
                val alignment = AacEncoder.encode(stemPcm[i], target) {
                    onProgress("writing", "음원 저장 중", 0.8f + (i + it * 0.9f) * 0.05f)
                }
                require(AudioPcm.decode(target, verification, alignment) == frames)
                verification.delete(); alignments += alignment
            }
            timings["aacMs"] = (System.nanoTime() - encodingStarted) / 1_000_000
            timings["separationTotalMs"] = (System.nanoTime() - started) / 1_000_000
            Result(completed.toList(), frames, timings.toMap(), alignments)
        } catch (e: Exception) {
            completed.forEach { it.delete() }
            cancel.ensureActive()
            throw e
        } finally {
            withContext(NonCancellable) { terminate.cancelAndJoin() }
            runOptions.close()
            work.deleteRecursively()
        }
    }
}
