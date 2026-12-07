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
private fun scanFiles(dir: Path) =
    Konsist.scopeFromExternalDirectory(dir.toString()).files.filterNot { "/build/" in it.path }

// What every rule finds under dir, each finding at its file relative to dir.
private fun runRules(dir: Path): List<Finding> =
    rules.flatMap { it(scanFiles(dir)) }.map { it.copy(file = it.file.removePrefix("$dir/")) }

// What the rules find over the fixtures, read once for both tests.
private val fixtureFindings by lazy { runRules(fixtures) }

// A rule is a public function of Rules.kt that takes the files, named check and the rule's name, which its findings
// carry.
private fun Method.isRule() = Modifier.isPublic(modifiers) && parameterTypes.contentEquals(arrayOf(List::class.java))

private fun spellRule(function: String) = function.removePrefix("check")

class RulesTest {
    // The build's feature modules keep every rule.
    @Test
    fun featureModulesKeepTheRules() {
        assertEquals(emptyList(), runRules(android.resolve("feature")))
    }

    // Lottie is imported by StickerAnimation alone anywhere in the build, not only in a feature module; the rule's own
    // fixtures, which import it on purpose, are not the build.
    @Test
    fun onlyTheStickerCellImportsLottie() {
        val build = scanFiles(android).filterNot { "/lint/konsist/src/test/fixtures/" in it.path }
        assertEquals(emptyList(), checkLottieImport(build))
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
                .map { spellRule(it.name) }
        val on = rules.map { spellRule((it as KFunction<*>).name) }
        assertEveryRuleIsOn(declared, on, fixtureFindings)
    }
}
