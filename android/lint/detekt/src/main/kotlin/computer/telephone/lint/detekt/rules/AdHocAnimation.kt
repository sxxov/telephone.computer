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
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtImportDirective

// AdHocAnimation: motion is designsystem's Motion.kt's, one content switch over AnimatedContent and one glide of a
// list's scroll (RFC 6.4), so a feature module and the rest of designsystem import nothing from Compose's animation
// packages and call none of their APIs or the lists' animated scrolls, as iOS's feature modules and DesignSystem
// outside its Motion folder call no withAnimation and animate no scroll. detekt.yml says where it applies. A list's own
// item animation (Modifier.animateItem) is the list's, not ad hoc.
class AdHocAnimation(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "Code animates through designsystem's Motion.kt, never Compose's animation APIs.",
            Debt.FIVE_MINS,
        )

    // Compose's animation packages are Motion.kt's, transitions such as fadeIn included, as iOS's feature modules write
    // no .animation or .transition.
    override fun visitImportDirective(importDirective: KtImportDirective) {
        val name = importDirective.importedFqName?.asString() ?: return
        if (name == ANIMATION || name.startsWith("$ANIMATION.")) {
            report(importDirective, "import ${importDirective.importPath}")
        }
    }

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.spelled() ?: return
        if (name in apis || asState.matches(name)) report(expression, name)
    }

    private fun report(
        element: KtElement,
        text: String,
    ) = report(CodeSmell(issue, Entity.from(element), "$text animates ad hoc: animate through designsystem's motion"))

    private companion object {
        const val ANIMATION = "androidx.compose.animation"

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
                // A scroll that animates on its own spring, not the glide's.
                "animateScrollBy",
                "animateScrollTo",
                "animateScrollToItem",
                "animateScrollToPage",
            )
    }
}
