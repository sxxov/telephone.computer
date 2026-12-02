package computer.telephone.lint.detekt

// The names the owner keeps though they begin with no verb, lint.yml's verbs keep as tools/cmd/generate writes it into
// gen/kept.txt, each pinned to its file from the repository's root.
internal class Kept(
    private val files: Map<String, List<String>>,
) {
    // A file is matched by its end, as detekt sees it by its absolute path.
    fun holds(
        name: String,
        path: String,
    ): Boolean = files[name].orEmpty().any { path == it || path.endsWith("/$it") }

    companion object {
        fun parse(text: String): Kept {
            val files = mutableMapOf<String, MutableList<String>>()
            text.lines().forEach { line ->
                val fields =
                    line
                        .substringBefore('#')
                        .trim()
                        .split(Regex("\\s+"))
                        .filter(String::isNotEmpty)
                when (fields.size) {
                    0 -> Unit
                    2 -> files.getOrPut(fields[0]) { mutableListOf() } += fields[1]
                    else -> error("kept.txt holds a line that is not `<name> <file>`")
                }
            }
            return Kept(files)
        }

        fun load(): Kept = parse(readResource("lint/kept.txt"))
    }
}
