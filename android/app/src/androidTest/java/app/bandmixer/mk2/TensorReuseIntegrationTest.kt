package app.bandmixer.mk2

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
class TensorReuseIntegrationTest {
    @Test fun changedDirectInputsAndPinnedOutputsSurviveRepeatedRunsAndResultClose() {
        val assets = InstrumentationRegistry.getInstrumentation().context.assets
        val model = assets.open("reference/reusable_io.onnx").use { it.readBytes() }
        val environment = OrtEnvironment.getEnvironment()
        OrtSession.SessionOptions().use { options ->
            environment.createSession(model, options).use { session ->
                val input = ByteBuffer.allocateDirect(16 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
                val output = ByteBuffer.allocateDirect(64 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
                OnnxTensor.createTensor(environment, input, longArrayOf(1, 2, 8)).use { inputTensor ->
                    OnnxTensor.createTensor(environment, output, longArrayOf(1, 4, 2, 8)).use { outputTensor ->
                        val feeds = mapOf("mix" to inputTensor)
                        val pinned = mapOf("stems" to outputTensor)
                        repeat(3) { run ->
                            for (i in 0 until 16) input.put(i, (run * 100 + i).toFloat())
                            for (i in 0 until 64) output.put(i, Float.NaN)
                            session.run(feeds, pinned).use { }
                            // Read the original direct buffer after Result.close(), as production does.
                            for (i in 0 until 64) assertEquals((run * 100 + i % 16).toFloat(), output.get(i), 0f)
                        }
                    }
                }
            }
        }
    }
}
