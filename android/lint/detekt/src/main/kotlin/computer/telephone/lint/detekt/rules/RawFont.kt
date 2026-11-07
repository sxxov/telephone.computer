package computer.telephone.lint.detekt.rules

import computer.telephone.lint.detekt.spelled
import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtCallExpression

// RawFont: a feature module takes every font from the theme's type styles, which designsystem's tokens feed (RFC 6.5),
// so it never makes a Font or a FontFamily. A size is RawDimension's or RawNumber's. The system families, such as
// FontFamily.Monospace, are allowed, as iOS's feature modules may name a system design.
class RawFont(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A feature module takes its fonts from the theme's type styles, never makes one.",
            Debt.FIVE_MINS,
        )

    // A family's fonts are part of the font it makes, so a FontFamily(Font(...)) is one finding, at the family.
    override fun visitCallExpression(expression: KtCallExpression) {
        val name = expression.calleeExpression?.spelled()
        if (name in fonts) {
            report(
                CodeSmell(
                    issue,
                    Entity.from(expression),
                    "$name(...) makes a font: take a type style from MaterialTheme.typography",
                ),
            )
            return
        }
        super.visitCallExpression(expression)
    }

    private companion object {
        val fonts = setOf("Font", "FontFamily")
    }
}
