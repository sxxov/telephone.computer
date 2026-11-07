package computer.telephone.lint.detekt.rules

import computer.telephone.lint.detekt.spelled
import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtAnnotationEntry
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtSimpleNameExpression

// PlatformCheck: a feature module checks no platform, its API level or its device; designsystem absorbs the difference
// (RFC 6.5), as on iOS. It finds Build and BuildCompat read by their names or written out in full, any import of them
// (renamed, nested or through android.os.*), SDK_INT however it was imported, and the API-level annotations.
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

    // An import is one finding, so its own names are not visited.
    override fun visitImportDirective(importDirective: KtImportDirective) {
        val name = importDirective.importedFqName?.asString() ?: return
        val all = importDirective.isAllUnder && name in packages
        if (all || builds.any { name == it || name.startsWith("$it.") }) {
            report(importDirective, "import ${importDirective.importPath}")
        }
    }

    // Build.VERSION.SDK_INT is one finding, at Build.VERSION: the expression whose receiver is Build itself.
    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        if (expression.receiverExpression.spelled() in receivers) report(expression)
    }

    // SDK_INT not reached through Build: imported on its own, or through an import of VERSION.
    override fun visitSimpleNameExpression(expression: KtSimpleNameExpression) {
        super.visitSimpleNameExpression(expression)
        if (expression.getReferencedName() != "SDK_INT") return
        val on = (expression.parent as? KtDotQualifiedExpression)?.receiverExpression?.spelled().orEmpty()
        if (receivers.none { on == it || on.startsWith("$it.") }) report(expression)
    }

    override fun visitAnnotationEntry(annotationEntry: KtAnnotationEntry) {
        super.visitAnnotationEntry(annotationEntry)
        if (annotationEntry.shortName?.asString() in annotations) report(annotationEntry)
    }

    private fun report(
        element: KtElement,
        text: String = element.text,
    ) = report(CodeSmell(issue, Entity.from(element), "$text checks the platform: designsystem absorbs the difference"))

    private companion object {
        val builds = setOf("android.os.Build", "androidx.core.os.BuildCompat")
        val packages = builds.map { it.substringBeforeLast('.') }.toSet()
        val receivers = builds + builds.map { it.substringAfterLast('.') }
        val annotations = setOf("RequiresApi", "TargetApi")
    }
}
