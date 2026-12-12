package computer.telephone.media

import java.io.DataInputStream
import java.io.EOFException
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal enum class Orientation {
    NORMAL,
    FLIP_HORIZONTAL,
    ROTATE_180,
    FLIP_VERTICAL,
    TRANSPOSE,
    ROTATE_90,
    TRANSVERSE,
    ROTATE_270,
}

private const val JPEG_START = 0xFFD8
private const val JPEG_MARKER = 0xFF
private const val START_OF_SCAN = 0xDA
private const val END_OF_IMAGE = 0xD9
private const val APP1 = 0xE1
private const val EXIF_PREFIX_BYTES = 6
private const val TIFF_HEADER_BYTES = 8
private const val TIFF_BIG_ENDIAN = 0x4D4D
private const val TIFF_LITTLE_ENDIAN = 0x4949
private const val TIFF_MAGIC = 42
private const val TIFF_ENTRY_BYTES = 12
private const val ORIENTATION_TAG = 0x0112
private const val SHORT_FORMAT = 3
private const val VALUE_COUNT_OFFSET = 4
private const val VALUE_OFFSET = 8

// BitmapFactory leaves EXIF rotation to the caller. Read only IFD0's orientation, without traversing any EXIF offsets
// beyond that directory. Android Lint rejects the framework reader for security bugs on older SDKs.
internal fun readJpegOrientation(file: File): Orientation =
    DataInputStream(file.inputStream().buffered()).use { input ->
        try {
            input.readOrientation() ?: Orientation.NORMAL
        } catch (_: EOFException) {
            Orientation.NORMAL
        }
    }

private fun DataInputStream.readOrientation(): Orientation? {
    if (readUnsignedShort() != JPEG_START) return null
    return findOrientation()
}

private fun DataInputStream.findOrientation(): Orientation? {
    var orientation: Orientation? = null
    while (orientation == null && readUnsignedByte() == JPEG_MARKER) {
        var marker = readUnsignedByte()
        while (marker == JPEG_MARKER) marker = readUnsignedByte()
        if (marker == START_OF_SCAN || marker == END_OF_IMAGE) break
        val bytes = readUnsignedShort() - Short.SIZE_BYTES
        if (bytes < 0) throw EOFException()
        if (marker == APP1) {
            val segment = ByteArray(bytes).also(::readFully)
            orientation = readExifOrientation(segment)
        } else if (skipBytes(bytes) != bytes) {
            throw EOFException()
        }
    }
    return orientation
}

private fun readExifOrientation(segment: ByteArray): Orientation? {
    val prefix = "Exif\u0000\u0000".toByteArray(Charsets.US_ASCII)
    if (segment.size < EXIF_PREFIX_BYTES + TIFF_HEADER_BYTES ||
        !prefix.indices.all { segment[it] == prefix[it] }
    ) {
        return null
    }
    val tiff = ByteBuffer.wrap(segment, EXIF_PREFIX_BYTES, segment.size - EXIF_PREFIX_BYTES).slice()
    val order =
        when (tiff.short.toInt()) {
            TIFF_BIG_ENDIAN -> ByteOrder.BIG_ENDIAN
            TIFF_LITTLE_ENDIAN -> ByteOrder.LITTLE_ENDIAN
            else -> null
        }
    return order?.let { readOrientationDirectory(tiff.order(it)) }
}

private fun readOrientationDirectory(tiff: ByteBuffer): Orientation? {
    val magic = tiff.short.toInt()
    val directory = tiff.int
    if (magic != TIFF_MAGIC || directory !in TIFF_HEADER_BYTES..tiff.limit() - Short.SIZE_BYTES) return null
    val count = tiff.getShort(directory).toInt() and UShort.MAX_VALUE.toInt()
    val entries = directory + Short.SIZE_BYTES
    return if (count <= (tiff.limit() - entries) / TIFF_ENTRY_BYTES) {
        (0 until count).firstNotNullOfOrNull { readOrientationEntry(tiff, entries + it * TIFF_ENTRY_BYTES) }
    } else {
        null
    }
}

private fun readOrientationEntry(
    tiff: ByteBuffer,
    entry: Int,
): Orientation? {
    val tag = tiff.getShort(entry).toInt()
    val type = tiff.getShort(entry + Short.SIZE_BYTES).toInt()
    val count = tiff.getInt(entry + VALUE_COUNT_OFFSET)
    return if (tag == ORIENTATION_TAG && type == SHORT_FORMAT && count == 1) {
        Orientation.entries.getOrNull(tiff.getShort(entry + VALUE_OFFSET).toInt() - 1)
    } else {
        null
    }
}
