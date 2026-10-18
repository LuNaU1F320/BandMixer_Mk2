package app.bandmixer.mk2.separation

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import app.bandmixer.mk2.audio.AudioPcm
import app.bandmixer.mk2.audio.FlacEncoder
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

class OnDeviceSeparator(private val context: Context) {
    data class Result(val files: List<File>, val frames: Long, val timingsMs: Map<String, Long>)

    suspend fun separate(sourceFile: File, outputDir: File,
        onProgress: (String, String, Float?) -> Unit): Result {
        check(outputDir.isDirectory || outputDir.mkdirs())
        val work = File(outputDir, ".separating").apply { check(mkdirs()) }
        val cancel = currentCoroutineContext()
        val completed = mutableListOf<File>()
        val timings = linkedMapOf<String, Long>()
        val started = System.nanoTime()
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
            val stemPcm = PcmMath.STEMS.map { File(work, "$it.pcm") }
            val outputs = stemPcm.map { it.outputStream().buffered(65536) }
            try {
                OrtSession.SessionOptions().use { options ->
                    options.setIntraOpNumThreads(4); options.setInterOpNumThreads(1)
                    val env = OrtEnvironment.getEnvironment()
                    val sessionStarted = System.nanoTime()
                    env.createSession(model.absolutePath, options).use { session ->
                        timings["sessionMs"] = (System.nanoTime() - sessionStarted) / 1_000_000
                        val shape = (session.inputInfo["mix_spec"]?.info as? ai.onnxruntime.TensorInfo)?.shape
                        require(shape?.contentEquals(longArrayOf(1, 4, ScnetSpectrum.BINS.toLong(), ScnetSpectrum.FRAMES.toLong())) == true) { "분리 모델 입력 규격이 다릅니다." }
                        val n = PcmMath.SEGMENT
                        val synthesis = StemOverlapAdd()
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
                                    var offset = 0L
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
                                            session.run(feeds, pinnedOutputs).use { }
                                        }
                                        inferenceNanos += System.nanoTime() - inferenceStarted
                                        cancel.ensureActive()
                                        val synthesisStarted = System.nanoTime()
                                        synthesis.add(spectral.inverse(outputBuffer, normalization), length)
                                        val count = minOf(PcmMath.STRIDE, length)
                                        for (stem in 0..3) {
                                            synthesis.write(stem, count, writeBuffer)
                                            outputs[stem].write(writeBuffer.array(), 0, count * 4)
                                        }
                                        synthesis.advance(count)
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
            val flacStarted = System.nanoTime()
            for (i in 0..3) {
                cancel.ensureActive()
                val target = File(outputDir, "${PcmMath.STEMS[i]}.flac")
                check(!target.exists()) { "동일한 파트 파일이 이미 존재합니다." }
                completed.add(target)
                onProgress("writing", "FLAC 저장 중: ${PcmMath.STEMS[i]}", 0.8f + i * 0.05f)
                FlacEncoder.encode(stemPcm[i], target)
                FlacEncoder.validateFormat(target, frames)
            }
            timings["flacMs"] = (System.nanoTime() - flacStarted) / 1_000_000
            timings["separationTotalMs"] = (System.nanoTime() - started) / 1_000_000
            return Result(completed.toList(), frames, timings.toMap())
        } catch (e: Exception) {
            completed.forEach { it.delete() }
            throw e
        } finally { work.deleteRecursively() }
    }
}
