package computer.telephone.lint.detekt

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
import kotlin.io.path.readText
import kotlin.io.path.relativeTo
import kotlin.io.path.writeText
import kotlin.test.assertEquals
import kotlin.test.assertNull

// The fixtures are a feature module, where every rule applies, and designsystem, where none does. Gradle runs the
// tests in this module's folder.
private val fixtures = Path.of("src/test/fixtures").absolute()

private val provider = TelephoneRuleSetProvider()

// What our rule set finds over the fixtures, with detekt.yml as check:android runs it: one finding a line, as
// file:line: Rule: message, the file relative to the fixtures, sorted.
@OptIn(UnstableApi::class)
private val findings: List<String> by lazy {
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
    result.container!!
        .findings[provider.ruleSetId]
        .orEmpty()
        .map {
            val file =
                it.location.filePath.absolutePath
                    .relativeTo(fixtures)
                    .invariantSeparatorsPathString
            "$file:${it.location.source.line}: ${it.id}: ${it.message}"
        }.sorted()
}

class RulesTest {
    // The rules find what src/test/findings.txt lists, and tools/kotlinrules_test.go holds that list to the fixtures'
    // marks. A rule or fixture that changes what is found changes the list in the same commit: build/findings.txt
    // holds what they found, to review and copy over it.
    @Test
    fun rulesFindTheListedFindings() {
        val found = findings.joinToString("\n", postfix = "\n")
        Path.of("build/findings.txt").writeText(found)
        assertEquals(Path.of("src/test/findings.txt").readText(), found, "see build/findings.txt")
    }

    // The meta-test: every rule in rules/ is in the provider, and detekt.yml switches it on, so it finds something.
    @Test
    fun everyRuleIsOn() {
        val files =
            Path
                .of("src/main/kotlin/computer/telephone/lint/detekt/rules")
                .listDirectoryEntries("*.kt")
                .map { it.nameWithoutExtension }
        val provided = provider.instance(Config.empty).rules.map { it.ruleId }
        assertEquals(files.sorted(), provided.sorted(), "a rule in rules/ is missing from TelephoneRuleSetProvider")
        val reported = findings.map { it.substringAfter(": ").substringBefore(':') }.toSet()
        assertEquals(provided.toSet(), reported, "a rule finds nothing: switch it on in detekt.yml, and mark it")
    }
}
