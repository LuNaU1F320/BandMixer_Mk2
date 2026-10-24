package app.bandmixer.mk2.library

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.util.UUID
import kotlin.math.max

// Platform EXIF is available on every supported API; retain the pinned dependency set.
@android.annotation.SuppressLint("ExifInterface")
object CoverArtwork {
    suspend fun replace(context: Context, trackId: String, uri: Uri) {
        val store = TrackManager.get(context)
        val track = requireNotNull(store.getTrack(trackId)) { "곡이 없습니다." }
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "이미지를 읽을 수 없습니다." }
        val options = BitmapFactory.Options().apply { inSampleSize = 1 }
        while (max(bounds.outWidth, bounds.outHeight) / options.inSampleSize > 2048) options.inSampleSize *= 2
        val bitmap = requireNotNull(resolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, options) })
        val orientation = resolver.openInputStream(uri).use { input ->
            if (input == null) android.media.ExifInterface.ORIENTATION_NORMAL else runCatching {
                android.media.ExifInterface(input).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
            }.getOrDefault(android.media.ExifInterface.ORIENTATION_NORMAL)
        }
        val matrix = Matrix()
        when (orientation) {
            android.media.ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            android.media.ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            android.media.ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            android.media.ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            android.media.ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
        }
        val scale = minOf(1f, 1024f / max(bitmap.width, bitmap.height))
        matrix.postScale(scale, scale)
        val resized = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        val target = store.resolve("$trackId/cover-${UUID.randomUUID()}.jpg")
        var saved = false
        try {
            target.outputStream().use { check(resized.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
            currentCoroutineContext().ensureActive()
            check(store.updateCover(trackId, target)) { "곡이 삭제되었습니다." }
            saved = true
            track.cover?.let { store.resolve(it) }?.takeIf { it != target }?.delete()
        } finally {
            if (!saved) target.delete()
            if (resized !== bitmap) resized.recycle()
            bitmap.recycle()
        }
    }
}
