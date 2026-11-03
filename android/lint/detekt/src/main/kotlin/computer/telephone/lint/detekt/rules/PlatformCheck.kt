package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression

// PlatformCheck: a feature module checks no platform, its API level or its device; designsystem absorbs the difference
// (RFC 6.5). It finds android.os.Build where it is read, by its name or written out in full; Konsist's FeatureImport
// finds its import, which could rename it.
class PlatformCheck(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A feature module checks no platform; designsystem absorbs the difference.",
            Debt.FIVE_MINS,
        )

    // Build.VERSION.SDK_INT is one finding, at Build.VERSION: the expression whose receiver is Build itself.
    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        if (expression.receiverExpression.text in build) {
            report(
                CodeSmell(
                    issue,
                    Entity.from(expression),
                    "${expression.text} checks the platform: designsystem absorbs the difference",
                ),
            )
        }
    }

    private companion object {
        val build = setOf("Build", "android.os.Build")
    }
}
