package computer.telephone.lint.detekt

// The lists in tools/lint, which lint/detekt's build copies into the jar's lint/ folder.
internal fun readResource(path: String): String =
    checkNotNull(Lexicon::class.java.classLoader.getResource(path)) {
        "a list of tools/lint is not in the rule set's jar"
    }.readText()
