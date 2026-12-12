package computer.telephone.media

/** The thumbnail's longer side and the waveform's bar count come from the caller. */
data class Previews(
    val thumbnailSide: Int,
    val waveformBars: Int,
)
