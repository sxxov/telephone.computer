package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression
import org.jetbrains.kotlin.psi.KtExpression

// RawColor: a feature module takes every colour from the theme, which designsystem's tokens feed (RFC 6.5), so it
// never makes one: no Color(...), and no Color constant but the two that mean no colour, by its name or written out in
// full.
class RawColor(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A feature module takes its colours from the theme, never makes one.",
            Debt.FIVE_MINS,
        )

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text == "Color") report(expression)
    }

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        val selector = expression.selectorExpression ?: return
        val name = (selector as? KtCallExpression)?.calleeExpression?.text ?: selector.text
        val receiver = expression.receiverExpression.text
        if ((receiver == "Color" || receiver.endsWith(".Color")) && name !in noColour) report(expression)
    }

    private fun report(expression: KtExpression) =
        report(
            CodeSmell(
                issue,
                Entity.from(expression),
                "${expression.text} makes a colour: take it from MaterialTheme.colorScheme",
            ),
        )

    private companion object {
        val noColour = setOf("Unspecified", "Transparent")
    }
}
