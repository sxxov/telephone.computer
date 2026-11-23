package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.KtNodeTypes
import org.jetbrains.kotlin.psi.KtConstantExpression

// RawNumber: a feature module writes no number, as iOS's feature modules write none (RFC 6.5). Spacing, sizes, radii,
// opacity and durations are designsystem's tokens, motion is designsystem's (RFC 6.4), and a limit is the core's
// (RFC 8.4), so a number written in a feature is one of them copied by hand: in a constant, a companion object, a named
// argument or before .dp alike. A written 0 is no value, so it is allowed.
class RawNumber(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A feature module takes its numbers from designsystem's tokens or the core, never writes one.",
            Debt.FIVE_MINS,
        )

    override fun visitConstantExpression(expression: KtConstantExpression) {
        super.visitConstantExpression(expression)
        if (expression.node.elementType in numbers && !isZero(expression)) {
            report(
                CodeSmell(
                    issue,
                    Entity.from(expression),
                    "${expression.text} is a number: take it from designsystem's tokens, or a limit from the core",
                ),
            )
        }
    }

    // A zero is no size or count, so it is no token's, however it is written.
    private fun isZero(expression: KtConstantExpression) =
        expression.text.trimEnd('f', 'F', 'L').toDoubleOrNull() == 0.0

    private companion object {
        val numbers = setOf(KtNodeTypes.INTEGER_CONSTANT, KtNodeTypes.FLOAT_CONSTANT)
    }
}
