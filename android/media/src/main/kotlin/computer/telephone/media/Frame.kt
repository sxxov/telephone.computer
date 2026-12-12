package computer.telephone.media

internal data class Frame(
    val width: Int,
    val height: Int,
) {
    fun shrinkToFit(
        maxWidth: Int,
        maxHeight: Int,
    ): Frame {
        val scale = minOf(1.0, maxWidth.toDouble() / width, maxHeight.toDouble() / height)
        return Frame((width * scale).toInt().coerceAtLeast(1), (height * scale).toInt().coerceAtLeast(1))
    }

    fun roundDown(
        widthAlignment: Int,
        heightAlignment: Int,
    ): Frame = Frame(width - width % widthAlignment, height - height % heightAlignment)
}
