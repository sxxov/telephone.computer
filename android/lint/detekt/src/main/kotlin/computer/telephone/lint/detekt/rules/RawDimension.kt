package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtConstantExpression
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression
import org.jetbrains.kotlin.psi.KtExpression
import org.jetbrains.kotlin.psi.KtNameReferenceExpression

// RawDimension: a feature module takes every spacing, size and text size from designsystem's tokens (RFC 6.5), so it
// never makes a dp, sp or em from a number, whether the number is written there or held in a constant. A written 0 is
// no value, so it is allowed, as on iOS.
class RawDimension(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A feature module takes its dimensions from designsystem's tokens, never from a number.",
            Debt.FIVE_MINS,
        )

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        val unit = (expression.selectorExpression as? KtNameReferenceExpression)?.getReferencedName()
        if (unit in units && !zero(expression.receiverExpression)) report(expression)
    }

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val value = expression.valueArguments.singleOrNull()?.getArgumentExpression()
        if (expression.calleeExpression?.text == "Dp" && !zero(value)) report(expression)
    }

    // zero: the expression is a written 0, such as 0, 0f or 0.0.
    private fun zero(expression: KtExpression?) =
        expression is KtConstantExpression && expression.text.trimEnd('f', 'F', 'L').toDoubleOrNull() == 0.0

    private fun report(expression: KtExpression) =
        report(
            CodeSmell(
                issue,
                Entity.from(expression),
                "${expression.text} makes a dimension from a number: take a token from designsystem",
            ),
        )

    private companion object {
        val units = setOf("dp", "sp", "em")
    }
}
