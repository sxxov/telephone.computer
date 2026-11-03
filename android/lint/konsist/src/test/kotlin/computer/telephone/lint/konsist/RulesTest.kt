package computer.telephone.lint.konsist

import com.lemonappdev.konsist.api.Konsist
import computer.telephone.lint.findings.Finding
import computer.telephone.lint.findings.assertEveryRuleIsOn
import computer.telephone.lint.findings.assertListed
import org.junit.jupiter.api.Test
import java.lang.reflect.Method
import java.lang.reflect.Modifier
import java.nio.file.Path
import kotlin.reflect.KFunction
import kotlin.test.assertEquals

// Gradle runs the tests in this module's folder, android/lint/konsist.
private val android = Path.of("../..").toRealPath()
private val fixtures = Path.of("src/test/fixtures").toRealPath()

// The Kotlin files under dir, leaving out build output.
private fun files(dir: Path) =
    Konsist.scopeFromExternalDirectory(dir.toString()).files.filterNot { "/build/" in it.path }

// What every rule finds under dir, each finding at its file relative to dir.
private fun findings(dir: Path): List<Finding> =
    rules.flatMap { it(files(dir)) }.map { it.copy(file = it.file.removePrefix("$dir/")) }

// What the rules find over the fixtures, read once for both tests.
private val fixtureFindings by lazy { findings(fixtures) }

// A rule is a public function of Rules.kt that takes the files; its findings name it, capitalised.
private fun Method.isRule() = Modifier.isPublic(modifiers) && parameterTypes.contentEquals(arrayOf(List::class.java))

private fun rule(function: String) = function.replaceFirstChar { it.uppercase() }

class RulesTest {
    // The build's feature modules keep every rule.
    @Test
    fun featureModulesKeepTheRules() {
        assertEquals(emptyList(), findings(android.resolve("feature")))
    }

    @Test
    fun rulesFindTheListedFindings() = assertListed(fixtureFindings)

    // A rule is a public function in Rules.kt, switched on in rules.
    @Test
    fun everyRuleIsOn() {
        val declared =
            Class
                .forName("computer.telephone.lint.konsist.RulesKt")
                .declaredMethods
                .filter { it.isRule() }
                .map { rule(it.name) }
        val on = rules.map { rule((it as KFunction<*>).name) }
        assertEveryRuleIsOn(declared, on, fixtureFindings)
    }
}
