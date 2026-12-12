package computer.telephone.media

/** The caller supplies the chat's file capabilities until ChatCapabilities carries them. */
data class Accepts(
    val mimeTypes: Set<String>,
    val maxBytes: Long,
    val maxWidth: Int,
    val maxHeight: Int,
    val maxDurationMs: Long,
) {
    internal fun admits(mimeType: String): Boolean {
        val essence = mimeType.substringBefore(';')
        val type = essence.substringBefore('/')
        return mimeType in mimeTypes || essence in mimeTypes || "$type/*" in mimeTypes || "*/*" in mimeTypes
    }

    internal fun chooseMimeType(vararg names: String): String? =
        names.firstOrNull(mimeTypes::contains) ?: names.firstOrNull(::admits)
}
