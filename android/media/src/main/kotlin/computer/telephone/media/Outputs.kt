package computer.telephone.media

import java.io.File
import java.io.IOException

internal class Outputs(
    private val directory: File,
    private val active: () -> Unit,
) {
    fun checkActive() {
        active()
    }

    fun createFile(extension: String): File {
        if (!directory.isDirectory && !directory.mkdirs()) throw IOException()
        return File.createTempFile("part-", ".$extension", directory)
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
