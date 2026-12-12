package computer.telephone.media

import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.ByteBuffer
import java.nio.ByteOrder

class OrientationTest {
    @get:Rule
    val files = TemporaryFolder()

    @Test
    fun readsOrientationInEitherExifByteOrder() {
        for (order in listOf(ByteOrder.BIG_ENDIAN, ByteOrder.LITTLE_ENDIAN)) {
            val file = files.newFile()
            file.writeBytes(makeJpegHeader(order, directoryOffset = 8))
            assertEquals(Orientation.ROTATE_90, readJpegOrientation(file))
        }
    }

    @Test
    fun ignoresAnOrientationDirectoryOutsideItsSegment() {
        val file = files.newFile()
        file.writeBytes(makeJpegHeader(ByteOrder.LITTLE_ENDIAN, directoryOffset = Int.MAX_VALUE))
        assertEquals(Orientation.NORMAL, readJpegOrientation(file))
    }

    private fun makeJpegHeader(
        order: ByteOrder,
        directoryOffset: Int,
    ): ByteArray {
        val tiff =
            ByteBuffer
                .allocate(26)
                .order(order)
                .apply {
                    put(if (order == ByteOrder.BIG_ENDIAN) "MM".toByteArray() else "II".toByteArray())
                    putShort(42)
                    putInt(directoryOffset)
                    putShort(1)
                    putShort(0x0112)
                    putShort(3)
                    putInt(1)
                    putShort(6)
                    putShort(0)
                    putInt(0)
                }.array()
        val exif = "Exif\u0000\u0000".toByteArray(Charsets.US_ASCII) + tiff
        return ByteBuffer
            .allocate(exif.size + 8)
            .apply {
                putShort(0xffd8.toShort())
                putShort(0xffe1.toShort())
                putShort((exif.size + Short.SIZE_BYTES).toShort())
                put(exif)
                putShort(0xffd9.toShort())
            }.array()
    }
}
