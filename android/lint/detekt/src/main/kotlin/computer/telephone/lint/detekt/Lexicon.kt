package computer.telephone.lint.detekt

// The lexicon of first words, tools/lint/verbs.txt, as the Go analyzer tools/lint/verbs reads it: [verbs] may begin a
// name, [vague] may not, and [predicates] or a verb's -s form ask a yes/no question.
internal class Lexicon(
    private val verbs: Set<String>,
    private val vague: Set<String>,
    private val predicates: Set<String>,
) {
    enum class Sense { UNLISTED, ACTING, ASKING, VAGUE }

    fun classify(word: String): Sense =
        when {
            word in verbs -> Sense.ACTING
            word in predicates || isThirdPerson(word) -> Sense.ASKING
            word in vague -> Sense.VAGUE
            else -> Sense.UNLISTED
        }

    private fun isThirdPerson(word: String): Boolean {
        val stems =
            listOfNotNull(
                word.removeSuffix("ies").takeIf { word.endsWith("ies") }?.plus("y"),
                word.removeSuffix("es").takeIf { word.endsWith("es") },
                word.removeSuffix("s").takeIf { word.endsWith("s") },
            )
        return stems.any { it in verbs }
    }

    companion object {
        // A word listed twice would mean two things, so it fails, as in the Go analyzer.
        fun parse(text: String): Lexicon {
            val sections =
                mapOf(
                    "[verbs]" to mutableSetOf<String>(),
                    "[vague]" to mutableSetOf(),
                    "[predicates]" to mutableSetOf(),
                )
            var section: MutableSet<String>? = null
            text.lines().forEach { line ->
                val word = line.substringBefore('#').trim()
                when {
                    word.isEmpty() -> {
                        Unit
                    }

                    word in sections -> {
                        section = sections.getValue(word)
                    }

                    else -> {
                        val into = checkNotNull(section) { "verbs.txt lists a word before any [section]" }
                        check(word.all { it in 'a'..'z' }) { "verbs.txt lists a line that is not one lower-case word" }
                        check(sections.values.none { word in it }) { "verbs.txt lists a word twice" }
                        into += word
                    }
                }
            }
            return Lexicon(
                sections.getValue("[verbs]"),
                sections.getValue("[vague]"),
                sections.getValue("[predicates]"),
            )
        }

        fun load(): Lexicon = parse(readResource("lint/verbs.txt"))
    }
}
