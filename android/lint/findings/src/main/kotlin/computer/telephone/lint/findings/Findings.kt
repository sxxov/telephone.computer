package computer.telephone.lint.findings

import java.nio.file.Path
import kotlin.io.path.readText
import kotlin.io.path.writeText
import kotlin.test.assertEquals

// What a rule set's RulesTest proves over its src/test/fixtures, from its Findings. Gradle runs a module's tests in its
// folder, so the paths below are the rule set's own.

// assertListed: the rules found what src/test/findings.txt lists, and tools/lint/kotlin/kotlin_test.go holds that list
// to the fixtures' marks. A rule or fixture that changes what is found changes the list in the same commit:
// build/findings.txt holds what they found, to review and copy over it.
fun assertListed(found: List<Finding>) {
    val text = found.map(Finding::toString).sorted().joinToString("\n", postfix = "\n")
    Path.of("build/findings.txt").writeText(text)
    assertEquals(Path.of("src/test/findings.txt").readText(), text, "see build/findings.txt")
}

// assertEveryRuleIsOn is the meta-test: every rule the set declares is switched on, and each switched-on rule finds
// something in the fixtures, so a rule that is off or finds nothing fails.
fun assertEveryRuleIsOn(
    declared: Collection<String>,
    on: Collection<String>,
    found: List<Finding>,
) {
    assertEquals(declared.sorted(), on.sorted(), "a rule the set declares is not switched on")
    assertEquals(
        on.toSet(),
        found.map(Finding::rule).toSet(),
        "a rule finds nothing in the fixtures: switch it on, and mark what it finds",
    )
}
