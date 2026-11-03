package computer.telephone.lint.detekt

import computer.telephone.lint.marks.Finding
import computer.telephone.lint.marks.Marks
import io.github.detekt.tooling.api.DetektProvider
import io.github.detekt.tooling.api.spec.ProcessingSpec
import io.github.detekt.tooling.api.spec.RulesSpec
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.UnstableApi
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.absolute
import kotlin.io.path.invariantSeparatorsPathString
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.nameWithoutExtension
import kotlin.io.path.relativeTo
import kotlin.test.assertEquals
import kotlin.test.assertNull

// The fixtures are a feature module, where every rule applies, and designsystem, where none does. Gradle runs the
// tests in this module's folder.
private val fixtures = Path.of("src/test/fixtures").absolute()

private val provider = TelephoneRuleSetProvider()

// The findings of our rule set over the fixtures, with detekt.yml as check:android runs it.
@OptIn(UnstableApi::class)
private val findings: List<Finding> by lazy {
    val spec =
        ProcessingSpec {
            project { inputPaths = listOf(fixtures) }
            config {
                configPaths = listOf(Path.of("detekt.yml"))
                useDefaultConfig = true
            }
            rules { maxIssuePolicy = RulesSpec.MaxIssuePolicy.AllowAny }
            logging {
                outputChannel = StringBuilder()
                errorChannel = StringBuilder()
            }
        }
    val result = DetektProvider.load().get(spec).run()
    assertNull(result.error)
    result.container!!.findings[provider.ruleSetId].orEmpty().map {
        val file =
            it.location.filePath.absolutePath
                .relativeTo(fixtures)
                .invariantSeparatorsPathString
        Finding("$file:${it.location.source.line}", "${it.id}: ${it.message}")
    }
}

class RulesTest {
    // Each rule reports the fixtures' marks, and nothing else.
    @Test
    fun rulesReportTheMarks() {
        assertEquals(emptyList(), Marks.read(fixtures).compare(findings))
    }

    // The meta-test: every rule in rules/ is in the provider, and detekt.yml switches it on, so it reports at least
    // one mark.
    @Test
    fun everyRuleIsOn() {
        val files =
            Path
                .of("src/main/kotlin/computer/telephone/lint/detekt/rules")
                .listDirectoryEntries("*.kt")
                .map { it.nameWithoutExtension }
        val provided = provider.instance(Config.empty).rules.map { it.ruleId }
        assertEquals(files.sorted(), provided.sorted(), "a rule in rules/ is missing from TelephoneRuleSetProvider")
        val reported = findings.map { it.message.substringBefore(':') }.toSet()
        assertEquals(provided.toSet(), reported, "a rule reports nothing: switch it on in detekt.yml, and mark it")
    }
}
