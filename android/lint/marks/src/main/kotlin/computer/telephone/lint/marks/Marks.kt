package computer.telephone.lint.marks

import java.nio.file.Path
import kotlin.io.path.extension
import kotlin.io.path.invariantSeparatorsPathString
import kotlin.io.path.isRegularFile
import kotlin.io.path.readLines
import kotlin.io.path.relativeTo
import kotlin.io.path.walk

// A Finding is what a rule reports: where, as file:line with the file relative to the fixture's root, and what.
data class Finding(
    val at: String,
    val message: String,
)

// Marks are a fixture's inline expectations, as tools/driver reads them for the Go analyzers. A line that ends in
// `// want "<pattern>"` expects one finding there, whose message the pattern, a regular expression, finds.
class Marks private constructor(
    private val marks: Map<String, Regex>,
) {
    // The patterns, by where they expect a finding.
    val all: Map<String, Regex> get() = marks

    // How findings differ from the marks: a finding with no mark at its line, or one the mark does not find, and a
    // mark that no finding met. Empty when they agree.
    fun compare(findings: List<Finding>): List<String> {
        val open = marks.toMutableMap()
        val problems = mutableListOf<String>()
        for (finding in findings.sortedBy { it.at }) {
            val mark = open.remove(finding.at)
            if (mark == null) {
                problems += "${finding.at}: unexpected finding: ${finding.message}"
            } else if (!mark.containsMatchIn(finding.message)) {
                problems += "${finding.at}: ${finding.message} does not match $mark"
            }
        }
        open.forEach { (at, mark) -> problems += "$at: no finding matched $mark" }
        return problems
    }

    companion object {
        private val want = Regex("""// want "([^"]*)"""")

        // read reads the marks of every .kt file under root.
        fun read(root: Path): Marks =
            Marks(
                root
                    .walk()
                    .filter { it.isRegularFile() && it.extension == "kt" }
                    .flatMap { file ->
                        val name = file.relativeTo(root).invariantSeparatorsPathString
                        file.readLines().withIndex().mapNotNull { (i, line) ->
                            want.find(line)?.let { "$name:${i + 1}" to Regex(it.groupValues[1]) }
                        }
                    }.toMap(),
            )
    }
}
