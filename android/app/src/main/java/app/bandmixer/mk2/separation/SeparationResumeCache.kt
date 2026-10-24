package app.bandmixer.mk2.separation

import app.bandmixer.mk2.audio.PcmMath
import app.bandmixer.mk2.audio.StemOverlapAdd
import com.google.gson.Gson
import java.io.*
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/** App-private single-song cache. PCM blocks are verified once on resume, never rewritten. */
internal class SeparationResumeCache(private val root: File) {
    data class Block(val frames: Int, val hashes: List<String>)
    data class Record(val key: String, val frames: Long, val offset: Long, val blocks: List<Block>, val overlapHash: String)
    lateinit var directory: File
        private set
    private var record: Record? = null
    private val gson = Gson()
    val pcm get() = (0..3).map { File(directory, "$it.pcm") }
    fun prepare(source: File, metadata: ByteArray, owner: String, check: () -> Unit = {}): Long {
        require(owner.matches(Regex("[a-fA-F0-9-]{36}")))
        val digest = MessageDigest.getInstance("SHA-256"); digest.update(metadata)
        source.inputStream().use { input ->
            val buffer = ByteArray(65536)
            while (true) { check(); val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
        }
        val key = hex(digest.digest())
        root.mkdirs(); directory = File(root, key)
        root.listFiles()?.filter { it.name.matches(Regex("[a-f0-9]{64}")) && it.name != key }?.forEach { it.deleteRecursively() }
        directory.mkdirs()
        val frames = source.length() / 4
        val manifest = File(directory, "checkpoint.json")
        record = if (manifest.isFile) runCatching {
            gson.fromJson(manifest.readText(), Record::class.java).also { saved ->
                require(saved.key == key && saved.frames == frames && saved.offset in 0..frames)
                require(saved.blocks.sumOf { it.frames.toLong() } == saved.offset)
                saved.blocks.forEachIndexed { i, block ->
                    require(block.frames in 1..PcmMath.STRIDE && block.hashes.size == 4)
                    require(i == saved.blocks.lastIndex || block.frames == PcmMath.STRIDE)
                    require(saved.offset == frames || block.frames == PcmMath.STRIDE)
                }
                pcm.forEachIndexed { stem, file ->
                    require(file.length() >= saved.offset * 4)
                    file.inputStream().use { input ->
                        val bytes = ByteArray(PcmMath.STRIDE * 4)
                        for (block in saved.blocks) {
                            check(); DataInputStream(input).readFully(bytes, 0, block.frames * 4)
                            require(hash(bytes, block.frames * 4) == block.hashes[stem])
                        }
                    }
                }
            }
        }.getOrElse { error ->
            if (error is kotlinx.coroutines.CancellationException) throw error
            null
        } else null
        if (record == null) {
            pcm.forEach { it.writeBytes(byteArrayOf()) }
            File(directory, "overlap.bin").delete(); manifest.delete()
            record = Record(key, frames, 0, emptyList(), "")
        }
        pcm.forEach { RandomAccessFile(it, "rw").use { file -> file.setLength(record!!.offset * 4) } }
        File(directory, "owner").writeText(owner)
        return record!!.offset
    }
    fun restore(synthesis: StemOverlapAdd): Boolean {
        val file = File(directory, "overlap.bin")
        return runCatching {
            val saved = record!!
            require(file.length() == (PcmMath.SEGMENT - PcmMath.STRIDE).toLong() * 9 * 4 + 8)
            require(hash(file.readBytes()) == saved.overlapHash)
            DataInputStream(file.inputStream().buffered()).use { input ->
                require(input.readLong() == saved.offset); synthesis.restore(input)
            }; true
        }.getOrDefault(false)
    }
    fun commit(offset: Long, count: Int, hashes: List<String>, synthesis: StemOverlapAdd) {
        val old = record!!
        require(offset == old.offset + count && offset <= old.frames)
        val temp = File(directory, "overlap.tmp")
        FileOutputStream(temp).use { stream ->
            val data = DataOutputStream(stream); data.writeLong(offset); synthesis.save(data); data.flush(); stream.fd.sync()
        }
        val next = old.copy(offset = offset, blocks = old.blocks + Block(count, hashes), overlapHash = hash(temp.readBytes()))
        replace(temp, File(directory, "overlap.bin"))
        val json = File(directory, "checkpoint.tmp")
        FileOutputStream(json).use { it.write(gson.toJson(next).toByteArray()); it.fd.sync() }
        replace(json, File(directory, "checkpoint.json")); record = next
    }
    fun remove(owner: String) {
        root.listFiles()?.filter { it.name.matches(Regex("[a-f0-9]{64}")) }?.forEach {
            if (File(it, "owner").takeIf(File::isFile)?.readText() == owner) it.deleteRecursively()
        }
    }
    companion object {
        private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
        fun hash(bytes: ByteArray, count: Int = bytes.size): String = hex(MessageDigest.getInstance("SHA-256").apply { update(bytes, 0, count) }.digest())
        private fun replace(source: File, destination: File) {
            Files.move(source.toPath(), destination.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        }
    }
}
