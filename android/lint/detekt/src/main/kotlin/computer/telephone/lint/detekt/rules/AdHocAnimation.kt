package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtCallExpression

// AdHocAnimation: motion is designsystem's, one content switch over AnimatedContent (RFC 6.4), so a feature module
// calls none of Compose's animation APIs, as iOS's feature modules call no withAnimation. A list's own item animation
// (Modifier.animateItem) and its scrolling are the list's, not ad hoc.
class AdHocAnimation(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A feature module animates through designsystem's motion, never Compose's animation APIs.",
            Debt.FIVE_MINS,
        )

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        if (name in apis || asState.matches(name)) {
            report(
                CodeSmell(
                    issue,
                    Entity.from(expression),
                    "$name animates ad hoc: animate through designsystem's motion",
                ),
            )
        }
    }

    private companion object {
        // animateFloatAsState and its siblings, by their shape.
        val asState = Regex("animate\\w*AsState")

        // The rest of Compose's animation entry points.
        val apis =
            setOf(
                "Animatable",
                "animate",
                "animateDecay",
                "animateContentSize",
                "updateTransition",
                "rememberTransition",
                "rememberInfiniteTransition",
                "AnimatedVisibility",
                "AnimatedContent",
                "Crossfade",
            )
    }
}
