package computer.telephone.lint.detekt.rules

import computer.telephone.lint.detekt.spell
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
// never makes one: no Color(...), no colour parsed from a string or read from a resource, and no Color constant but
// the two that mean no colour, Compose's or Android's, by its name or written out in full. Konsist's FeatureAlias keeps
// Color from another name.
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

    // A maker called on Color itself, as in Color.parseColor(...), is the qualified expression's one finding.
    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val on = (expression.parent as? KtDotQualifiedExpression)?.takeIf { it.selectorExpression == expression }
        if (expression.calleeExpression?.spell() in makers && on?.receiverExpression?.let(::isColour) != true) {
            report(expression)
        }
    }

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        val selector = expression.selectorExpression ?: return
        if (isColour(expression.receiverExpression) && selector.spell() !in noColour) report(expression)
    }

    // Compose's Color and Android's alike, by name or written out.
    private fun isColour(expression: KtExpression): Boolean =
        expression.spell().let { it == "Color" || it?.endsWith(".Color") == true }

    private fun report(expression: KtExpression) =
        report(
            CodeSmell(
                issue,
                Entity.from(expression),
                "${expression.text} makes a colour: take it from MaterialTheme.colorScheme",
            ),
        )

    private companion object {
        // Compose's Color(...) and colorResource(...); Android's parseColor and its KTX toColorInt, called without
        // Color's name; and the resource readers getColor and getColorStateList, on ContextCompat, a Context or
        // Resources alike.
        val makers = setOf("Color", "colorResource", "parseColor", "toColorInt", "getColor", "getColorStateList")
        val noColour = setOf("Unspecified", "Transparent")
    }
}
