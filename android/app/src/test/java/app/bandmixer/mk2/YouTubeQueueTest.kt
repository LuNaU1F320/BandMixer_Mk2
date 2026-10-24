package app.bandmixer.mk2

import app.bandmixer.mk2.separation.YouTubeSeparationQueue
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files
import java.io.File
import java.io.IOException

class YouTubeQueueTest {
    private fun fixture(test: (File) -> Unit) {
        val dir = Files.createTempDirectory("queue-test").toFile()
        try { test(File(dir, "queue.json")) } finally { dir.deleteRecursively() }
    }
    @Test fun runsOneAtATimeAndFailureContinues() = fixture { file ->
        val queue = YouTubeSeparationQueue(file)
        queue.append(listOf("jNQXAC9IVRw", "https://youtu.be/aqz-KE-bpKQ"))
        val first = queue.takeNext()!!; assertNull(queue.takeNext())
        queue.finish(first.id, "failed", "network")
        assertNotEquals(first.id, queue.takeNext()!!.id)
        assertEquals("network", queue.snapshot().items.first().detail)
    }
    @Test fun restorePausesRunningAndOmitsCommittedIDs() = fixture { file ->
        val queue = YouTubeSeparationQueue(file)
        queue.append(listOf("jNQXAC9IVRw", "aqz-KE-bpKQ"))
        val first = queue.takeNext()!!
        val restored = YouTubeSeparationQueue(file); restored.restore(emptySet())
        assertTrue(restored.paused); assertEquals("cancelled", restored.snapshot().items.first().state)
        assertNull(restored.takeNext())
        val committed = YouTubeSeparationQueue(file); committed.restore(setOf(first.id))
        assertEquals(1, committed.snapshot().items.size)
        committed.resume(); assertEquals("running", committed.takeNext()!!.state)
    }
    @Test fun cancelKeepsRemainingAndRetryMovesToFront() = fixture { file ->
        val queue = YouTubeSeparationQueue(file)
        queue.append(listOf("jNQXAC9IVRw", "aqz-KE-bpKQ"))
        val first = queue.takeNext()!!; queue.pause(); queue.finish(first.id, "cancelled", "cancel")
        assertNull(queue.takeNext()); assertEquals("waiting", queue.snapshot().items.last().state)
        queue.retry(first.id); assertEquals(first.id, queue.takeNext()!!.id)
    }
    @Test fun invalidBatchDoesNotPartiallyAppend() = fixture { file ->
        val queue = YouTubeSeparationQueue(file)
        assertThrows(IllegalArgumentException::class.java) { queue.append(listOf("jNQXAC9IVRw", "https://example.com/invalid")) }
        assertTrue(queue.snapshot().items.isEmpty()); assertFalse(file.exists())
    }
    @Test fun runningCannotBeRemovedAndSnapshotsDoNotMutateOwner() = fixture { file ->
        val queue = YouTubeSeparationQueue(file); queue.append(listOf("jNQXAC9IVRw"))
        val running = queue.takeNext()!!; assertNull(queue.remove(running.id))
        queue.snapshot().items.first().state = "complete"
        assertEquals("running", queue.snapshot().items.first().state)
    }
    @Test fun failedSaveDoesNotPublishOrReplacePriorQueue() = fixture { file ->
        val queue = YouTubeSeparationQueue(file); queue.append(listOf("jNQXAC9IVRw"))
        val prior = file.readText()
        File(file.parentFile, "queue.json.tmp").mkdir()
        assertThrows(IOException::class.java) { queue.append(listOf("aqz-KE-bpKQ")) }
        assertEquals(prior, file.readText()); assertEquals(1, queue.snapshot().items.size)
    }
}
