package computer.telephone.media

import android.webkit.MimeTypeMap

internal fun prepareDocument(
    pick: Pick,
    accepts: Accepts,
    outputs: Outputs,
): Preparation {
    val mimeType = pick.readMimeType() ?: "application/octet-stream"
    if (!accepts.admits(mimeType)) return Preparation.Refused(Refusal.NOT_CONVERTIBLE)
    val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType) ?: "bin"
    return pick.open()?.use { source ->
        val file = outputs.copyFile(source, extension, accepts.maxBytes)
        if (file != null) {
            Preparation.Prepared(PreparedFile(file, mimeType, null, 0L, byteArrayOf(), null))
        } else {
            Preparation.Refused(Refusal.TOO_LARGE)
        }
    } ?: Preparation.Refused(Refusal.NOT_CONVERTIBLE)
}
