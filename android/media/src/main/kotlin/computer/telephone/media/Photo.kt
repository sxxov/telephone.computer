package computer.telephone.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.os.Build
import java.io.File
import java.io.IOException

internal const val JPEG = "image/jpeg"
private const val JPEG_QUALITY = 90
private const val QUARTER_TURN = 90f
private const val HALF_TURN = 2 * QUARTER_TURN
private const val THREE_QUARTER_TURN = 3 * QUARTER_TURN

internal fun preparePhoto(
    source: File,
    accepts: Accepts,
    previews: Previews,
    outputs: Outputs,
): Preparation {
    if (!accepts.admits(JPEG) || accepts.maxWidth < 1 || accepts.maxHeight < 1) {
        return Preparation.Refused(Refusal.NOT_CONVERTIBLE)
    }
    val image = readImage(source, accepts)
    return image?.let { writePhoto(it, accepts, previews, outputs) } ?: Preparation.Refused(Refusal.NOT_CONVERTIBLE)
}

private fun writePhoto(
    image: Bitmap,
    accepts: Accepts,
    previews: Previews,
    outputs: Outputs,
): Preparation =
    try {
        val file = outputs.createFile("jpg")
        writeJpeg(image, file)
        if (file.length() > accepts.maxBytes) {
            Preparation.Refused(Refusal.TOO_LARGE)
        } else {
            val thumbnail = writeThumbnail(image, previews.thumbnailSide, outputs)
            Preparation.Prepared(
                PreparedFile(file, JPEG, Frame(image.width, image.height), 0L, byteArrayOf(), thumbnail),
            )
        }
    } finally {
        image.recycle()
    }

private fun readImage(
    source: File,
    accepts: Accepts,
): Bitmap? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return readLegacyImage(source, accepts)
    return try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(source)) { decoder, info, _ ->
            val frame = Frame(info.size.width, info.size.height).shrinkToFit(accepts.maxWidth, accepts.maxHeight)
            decoder.setTargetSize(frame.width, frame.height)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    } catch (_: ImageDecoder.DecodeException) {
        null
    }
}

private fun readLegacyImage(
    source: File,
    accepts: Accepts,
): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    source.inputStream().use { BitmapFactory.decodeFileDescriptor(it.fd, null, options) }
    if (options.outWidth < 1 || options.outHeight < 1 ||
        options.outMimeType in setOf("image/heic", "image/heif")
    ) {
        return null
    }
    val orientation = if (options.outMimeType == JPEG) readJpegOrientation(source) else Orientation.NORMAL
    val transpose = orientation >= Orientation.TRANSPOSE
    val width = if (transpose) options.outHeight else options.outWidth
    val height = if (transpose) options.outWidth else options.outHeight
    val frame = Frame(width, height).shrinkToFit(accepts.maxWidth, accepts.maxHeight)
    options.inJustDecodeBounds = false
    while (width / options.inSampleSize.coerceAtLeast(1) / 2 >= frame.width &&
        height / options.inSampleSize.coerceAtLeast(1) / 2 >= frame.height
    ) {
        options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    }
    val decoded = source.inputStream().use { BitmapFactory.decodeFileDescriptor(it.fd, null, options) }
    return decoded?.let { rotateImage(it, frame, orientation) }
}

private fun rotateImage(
    decoded: Bitmap,
    frame: Frame,
    orientation: Orientation,
): Bitmap {
    val transform = Matrix()
    when (orientation) {
        Orientation.FLIP_HORIZONTAL -> {
            transform.setScale(-1f, 1f)
        }

        Orientation.ROTATE_180 -> {
            transform.setRotate(HALF_TURN)
        }

        Orientation.FLIP_VERTICAL -> {
            transform.setScale(1f, -1f)
        }

        Orientation.TRANSPOSE -> {
            transform.setRotate(QUARTER_TURN)
            transform.postScale(-1f, 1f)
        }

        Orientation.ROTATE_90 -> {
            transform.setRotate(QUARTER_TURN)
        }

        Orientation.TRANSVERSE -> {
            transform.setRotate(THREE_QUARTER_TURN)
            transform.postScale(-1f, 1f)
        }

        Orientation.ROTATE_270 -> {
            transform.setRotate(THREE_QUARTER_TURN)
        }

        Orientation.NORMAL -> {
            Unit
        }
    }
    return decoded
        .replaceWith(Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, transform, true))
        .let { upright -> upright.replaceWith(Bitmap.createScaledBitmap(upright, frame.width, frame.height, true)) }
}

internal fun writeThumbnail(
    image: Bitmap,
    side: Int,
    outputs: Outputs,
): File? {
    if (side < 1) return null
    val frame = Frame(image.width, image.height).shrinkToFit(side, side)
    val thumbnail = Bitmap.createScaledBitmap(image, frame.width, frame.height, true)
    try {
        return outputs.createFile("jpg").also { writeJpeg(thumbnail, it) }
    } finally {
        if (thumbnail !== image) thumbnail.recycle()
    }
}

private fun writeJpeg(
    image: Bitmap,
    file: File,
) {
    file.outputStream().use { if (!image.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it)) throw IOException() }
}

private fun Bitmap.replaceWith(replacement: Bitmap): Bitmap {
    if (replacement !== this) recycle()
    return replacement
}
