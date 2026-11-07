package computer.telephone.lint.detekt

import computer.telephone.lint.findings.Finding
import computer.telephone.lint.findings.assertEveryRuleIsOn
import computer.telephone.lint.findings.assertListed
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
import kotlin.test.assertNull

// The fixtures are a feature module, where every rule applies; designsystem, where no rule of a feature module's does;
// and app, where the rules for every module, such as PrintOrLog, do. Gradle runs the tests in this module's folder.
private val fixtures = Path.of("src/test/fixtures").absolute()

private val provider = TelephoneRuleSetProvider()

// What detekt finds over the fixtures, with detekt.yml as check:android runs it, by rule set, each at its file relative
// to the fixtures.
@OptIn(UnstableApi::class)
private val found: Map<String, List<Finding>> by lazy {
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
    result.container!!.findings.mapValues { (_, findings) ->
        findings.map {
            val file =
                it.location.filePath.absolutePath
                    .relativeTo(fixtures)
                    .invariantSeparatorsPathString
            Finding(file, it.location.source.line, it.id, it.message)
        }
    }
}

// Our rule set's findings.
private val ours by lazy { found[provider.ruleSetId].orEmpty() }

// detekt's ForbiddenImport, which detekt.yml configures to refuse importing a printer or a logger: the half of
// PrintOrLog's ban that imports are.
private val imports by lazy { found["style"].orEmpty().filter { it.rule == "ForbiddenImport" } }

class RulesTest {
    @Test
    fun rulesFindTheListedFindings() = assertListed(ours + imports)

    // A rule is a file in rules/, in the provider, and switched on in detekt.yml.
    @Test
    fun everyRuleIsOn() {
        val files =
            Path
                .of("src/main/kotlin/computer/telephone/lint/detekt/rules")
                .listDirectoryEntries("*.kt")
                .map { it.nameWithoutExtension }
        assertEveryRuleIsOn(files, provider.instance(Config.empty).rules.map { it.ruleId }, ours)
    }
}
