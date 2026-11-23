package computer.telephone.lint.detekt

// The lower-case words of a name, split where camel case, an underscore, a space or a run of digits begins one. The
// plural of an acronym (IDs, URLs) ends in an s that begins no word, as in the Go analyzer.
internal fun splitWords(name: String): List<String> =
    name.split('_', ' ').flatMap { piece ->
        val words = mutableListOf<String>()
        var start = 0
        for (i in 1..piece.length) {
            if (i == piece.length || startsWord(piece, i)) {
                words += piece.substring(start, i).lowercase()
                start = i
            }
        }
        words.filter(String::isNotEmpty)
    }

private fun startsWord(
    piece: String,
    i: Int,
): Boolean {
    val prev = piece[i - 1]
    val here = piece[i]
    return when {
        prev.isDigit() != here.isDigit() -> {
            true
        }

        prev.isLowerCase() && here.isUpperCase() -> {
            true
        }

        prev.isUpperCase() && here.isUpperCase() && i + 1 < piece.length && piece[i + 1].isLowerCase() -> {
            piece[i + 1] != 's' || (i + 2 < piece.length && piece[i + 2].isLowerCase())
        }

        else -> {
            false
        }
    }
}
