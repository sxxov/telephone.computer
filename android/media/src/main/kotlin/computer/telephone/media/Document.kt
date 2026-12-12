package computer.telephone.media

import android.webkit.MimeTypeMap
import java.io.InputStream
import java.io.OutputStream

internal fun prepareDocument(
    pick: Pick,
    accepts: Accepts,
    outputs: Outputs,
): Preparation {
    val mimeType = pick.readMimeType() ?: "application/octet-stream"
    if (!accepts.admits(mimeType)) return Preparation.Refused(Refusal.NOT_CONVERTIBLE)
    val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType) ?: "bin"
    return pick.open()?.use { source ->
        val file = outputs.createFile(extension)
        val fits =
            file.outputStream().use { output ->
                copyBytes(source, output, accepts.maxBytes, outputs::checkActive)
            }
        if (fits) {
            Preparation.Prepared(PreparedFile(file, mimeType, null, 0L, byteArrayOf(), null))
        } else {
            Preparation.Refused(Refusal.TOO_LARGE)
        }
    } ?: Preparation.Refused(Refusal.NOT_CONVERTIBLE)
}

/** Stops copying as soon as the file cannot fit, including when a provider cannot report its size. */
internal fun copyBytes(
    input: InputStream,
    output: OutputStream,
    maxBytes: Long,
    active: () -> Unit,
): Boolean {
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    var remaining = maxBytes
    while (true) {
        active()
        val count = input.read(buffer)
        if (count == -1) return true
        if (count > remaining) return false
        output.write(buffer, 0, count)
        remaining -= count
    }
}
