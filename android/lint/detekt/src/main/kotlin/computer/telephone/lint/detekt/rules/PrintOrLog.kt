package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtCallableReferenceExpression
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtQualifiedExpression

// PrintOrLog: anywhere in the app, nothing prints or logs, so no secret or a message's text reaches logcat or a crash
// report (C21); the app has no logger that keeps them out. It finds println and print called or referenced on their
// own or through kotlin.io, anything reached through System.out or System.err, printStackTrace, and android.util.Log
// by its name, written out in full or imported. A method named print on a value is not banned, as on iOS.
class PrintOrLog(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Security,
            "The app prints and logs nothing, so no secret or raw content reaches the device's log.",
            Debt.FIVE_MINS,
        )

    // An import of Log, renamed or not, or of kotlin.io's printers, is one finding, so its own names are not visited.
    override fun visitImportDirective(importDirective: KtImportDirective) {
        val name = importDirective.importedFqName?.asString() ?: return
        if (name == LOG || name.startsWith("$LOG.") || name in printers.map { "$KOTLIN_IO.$it" }) {
            report(importDirective, "import ${importDirective.importPath}")
        }
    }

    // println(...) on its own; kotlin.io.println(...) and System.out.println(...) are their qualified expression's one
    // finding, and printer.print(...) is a method of the printer's.
    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        val qualified = (expression.parent as? KtQualifiedExpression)?.selectorExpression == expression
        if (name == STACK_TRACE || (name in printers && !qualified)) report(expression)
    }

    // Log.d(...), android.util.Log.d(...), System.err.write(...) and kotlin.io.print(...): one finding, at the
    // expression whose receiver is Log, the stream or kotlin.io.
    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        val on = expression.receiverExpression.text
        val selector = (expression.selectorExpression as? KtCallExpression)?.calleeExpression?.text
        if (on in sinks || (on == KOTLIN_IO && selector in printers)) report(expression)
    }

    // ::println, Log::d and System.out::println, passed where a function goes.
    override fun visitCallableReferenceExpression(expression: KtCallableReferenceExpression) {
        super.visitCallableReferenceExpression(expression)
        val on = expression.receiverExpression?.text
        val name = expression.callableReference.text
        if ((on == null && name in printers) || on in sinks) report(expression)
    }

    private fun report(
        element: KtElement,
        text: String = element.text,
    ) = report(CodeSmell(issue, Entity.from(element), "$text prints or logs: the app writes nothing to the device log"))

    private companion object {
        const val LOG = "android.util.Log"
        const val KOTLIN_IO = "kotlin.io"
        const val STACK_TRACE = "printStackTrace"
        val printers = setOf("println", "print")

        // Log, and the standard streams, by their names or written out in full.
        val sinks = setOf("Log", LOG) + listOf("System", "java.lang.System").flatMap { listOf("$it.out", "$it.err") }
    }
}
