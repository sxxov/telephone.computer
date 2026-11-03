package computer.telephone.lint.findings

import java.nio.file.Path
import kotlin.io.path.readText
import kotlin.io.path.writeText
import kotlin.test.assertEquals

// A rule set's findings over its src/test/fixtures, one a line as file:line: Rule: message, the file relative to the
// fixtures. Gradle runs a module's tests in its folder, so the paths below are the rule set's own.

// assertListed: the rules found what src/test/findings.txt lists, and tools/kotlinrules_test.go holds that list to the
// fixtures' marks. A rule or fixture that changes what is found changes the list in the same commit: build/findings.txt
// holds what they found, to review and copy over it.
fun assertListed(found: List<String>) {
    val text = found.sorted().joinToString("\n", postfix = "\n")
    Path.of("build/findings.txt").writeText(text)
    assertEquals(Path.of("src/test/findings.txt").readText(), text, "see build/findings.txt")
}

// assertEveryRuleIsOn is the meta-test: every rule the set declares is switched on, and each switched-on rule finds
// something in the fixtures, so a rule that is off or finds nothing fails.
fun assertEveryRuleIsOn(
    declared: Collection<String>,
    on: Collection<String>,
    found: List<String>,
) {
    assertEquals(declared.sorted(), on.sorted(), "a rule the set declares is not switched on")
    val reported = found.map { it.substringAfter(": ").substringBefore(':') }.toSet()
    assertEquals(on.toSet(), reported, "a rule finds nothing in the fixtures: switch it on, and mark what it finds")
}
