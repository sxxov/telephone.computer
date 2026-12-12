package computer.telephone.media

import java.io.File

/** What became of a pick. A refusal leaves the preparer's directory as it was. */
sealed interface Preparation {
    class Prepared(
        val file: PreparedFile,
    ) : Preparation

    data class Refused(
        val reason: Refusal,
    ) : Preparation
}

enum class Refusal {
    NOT_CONVERTIBLE,
    TOO_LARGE,
    TOO_LONG,
}

/** The file and preview metadata the caller hands to SendAttachment. */
class PreparedFile internal constructor(
    val file: File,
    val mimeType: String,
    frame: Frame?,
    val durationMs: Long,
    val waveform: ByteArray,
    val thumbnail: File?,
) {
    val bytes: Long = file.length()
    val width: Int = frame?.width ?: 0
    val height: Int = frame?.height ?: 0
}
