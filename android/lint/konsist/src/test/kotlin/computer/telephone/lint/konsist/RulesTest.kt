package computer.telephone.lint.konsist

import com.lemonappdev.konsist.api.Konsist
import computer.telephone.lint.marks.Finding
import computer.telephone.lint.marks.Marks
import org.junit.jupiter.api.Test
import java.lang.reflect.Method
import java.lang.reflect.Modifier
import java.nio.file.Path
import kotlin.reflect.KFunction
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// Gradle runs the tests in this module's folder, android/lint/konsist.
private val android = Path.of("../..").toRealPath()
private val fixtures = Path.of("src/test/fixtures").toRealPath()

// The Kotlin files under dir, leaving out build output.
private fun files(dir: Path) =
    Konsist.scopeFromExternalDirectory(dir.toString()).files.filterNot { "/build/" in it.path }

// What every rule finds under dir, each finding at its file relative to dir.
private fun findings(dir: Path): List<Finding> =
    rules.flatMap { it(files(dir)) }.map { it.copy(at = it.at.removePrefix("$dir/")) }

// A rule is a public function of Rules.kt that takes the files.
private fun Method.isRule() = Modifier.isPublic(modifiers) && parameterTypes.contentEquals(arrayOf(List::class.java))

class RulesTest {
    // The build's feature modules keep every rule.
    @Test
    fun featureModulesKeepTheRules() {
        assertEquals(emptyList(), findings(android.resolve("feature")))
    }

    // Each rule reports the fixtures' marks, and nothing else.
    @Test
    fun rulesReportTheMarks() {
        assertEquals(emptyList(), Marks.read(fixtures).compare(findings(fixtures)))
    }

    // The meta-test: every rule in Rules.kt is switched on in rules, and reports at least one mark.
    @Test
    fun everyRuleIsOn() {
        val declared =
            Class
                .forName("computer.telephone.lint.konsist.RulesKt")
                .declaredMethods
                .filter { it.isRule() }
                .map { it.name }
        val on = rules.map { (it as KFunction<*>).name }
        assertEquals(declared.sorted(), on.sorted(), "a rule in Rules.kt is missing from rules")
        for (rule in rules) {
            assertTrue(rule(files(fixtures)).isNotEmpty(), "${(rule as KFunction<*>).name} reports no mark")
        }
    }
}
