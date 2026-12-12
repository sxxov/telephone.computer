package computer.telephone.media

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

internal class Outputs(
    private val directory: File,
    val checkActive: () -> Unit,
) {
    fun createFile(extension: String): File {
        if (!directory.isDirectory && !directory.mkdirs()) throw IOException()
        return File.createTempFile("part-", ".$extension", directory)
    }

    fun copyFile(
        input: InputStream,
        extension: String,
        maxBytes: Long,
    ): File? {
        val file = createFile(extension)
        val fits = file.outputStream().use { output -> copyBytes(input, output, maxBytes) }
        return file.takeIf { fits }
    }

    // A picker provider need not know the input's size up front.
    private fun copyBytes(
        input: InputStream,
        output: OutputStream,
        maxBytes: Long,
    ): Boolean {
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        var remaining = maxBytes
        while (true) {
            checkActive()
            val count = input.read(buffer)
            if (count == -1) return true
            if (count > remaining) return false
            output.write(buffer, 0, count)
            remaining -= count
        }
    }

    fun finish(prepared: PreparedFile?) {
        if (prepared == null) {
            removeOutputs(directory)
        } else {
            val files = directory.listFiles() ?: throw IOException()
            files.filter { it != prepared.file && it != prepared.thumbnail }.forEach(::removeOutputs)
        }
    }
}

internal fun removeOutputs(path: File) {
    if (!path.deleteRecursively()) throw IOException("Could not remove prepared attachment")
}
