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
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtExpression
import org.jetbrains.kotlin.psi.KtImportList
import org.jetbrains.kotlin.psi.KtNameReferenceExpression
import org.jetbrains.kotlin.psi.KtNullableType
import org.jetbrains.kotlin.psi.KtQualifiedExpression
import org.jetbrains.kotlin.psi.KtSuperTypeListEntry
import org.jetbrains.kotlin.psi.KtTypeAlias
import org.jetbrains.kotlin.psi.KtUserType

// PrintOrLog: anywhere in the app, nothing prints or logs, so no secret or a message's text reaches logcat or a crash
// report (C21); the app has no logger that keeps them out. It finds each import, call and reference of a sink: println,
// print and dumpStack on their own, printStackTrace on any receiver, and any expression that names a sink (System.out,
// System.err, Thread.dumpStack, kotlin.io's printers, android.util's Log, LogPrinter and EventLog, java.util.logging),
// by its short name or written out, however it is used. It finds a sink's class renamed too, by an import, a typealias
// or a subclass, since a call through the new name spells no sink. A method named print on a value is not banned, as on
// iOS. It reads names, not types: style>ForbiddenMethodCall would match by type, but it needs type resolution, and the
// detekt run (lint/detekt's JavaExec) passes no --classpath.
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

    // println(...) and `println`(...) on their own, and printStackTrace() on anything. In a qualified expression a call
    // is that expression's: kotlin.io.println(...) and LogPrinter(...).println(...) are one finding each, and
    // printer.print(...) is a method of the printer's.
    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.spelled() ?: return
        if (name == STACK_TRACE || (name in alone && expression.parent !is KtQualifiedExpression)) report(expression)
    }

    // Log.d(...), System.out and android.util.EventLog.writeEvent(...), called, passed or kept in a value: one finding,
    // at the longest expression whose name starts with a sink's.
    override fun visitQualifiedExpression(expression: KtQualifiedExpression) {
        super.visitQualifiedExpression(expression)
        val outer = expression.parent as? KtQualifiedExpression
        val longer = outer != null && outer.receiverExpression == expression && sink(outer.spelled())
        if (sink(expression.spelled()) && !longer) report(expression)
    }

    // ::println, Log::d, Thread::dumpStack and failure::printStackTrace, passed where a function goes. A qualified
    // receiver that names a sink is the finding instead: System.out::println is System.out's.
    override fun visitCallableReferenceExpression(expression: KtCallableReferenceExpression) {
        super.visitCallableReferenceExpression(expression)
        val name = expression.callableReference.getReferencedName()
        val on = expression.receiverExpression
        val receiver = on?.spelled()
        val found = on is KtQualifiedExpression && sink(receiver)
        val named = if (on == null) name in alone else receiver != null && !found && sink("$receiver.$name")
        if (name == STACK_TRACE || named) report(expression)
    }

    // An import of a sink or of anything under one, renamed or not: import android.util.Log as Logcat, import
    // java.util.logging.*. Its names are not visited again as expressions. Kotlin imports System and Thread by default,
    // so an import of either only renames it: import java.lang.System as Platform.
    override fun visitImportList(importList: KtImportList) {
        importList.imports
            .filter { sinkOrHolder(it.importedFqName?.asString()) }
            .forEach { report(it, "import ${it.importPath}") }
    }

    // A typealias of a sink's class, whose name then spells none: typealias L = android.util.Log, then L.d(...).
    override fun visitTypeAlias(typeAlias: KtTypeAlias) {
        super.visitTypeAlias(typeAlias)
        val type = typeAlias.getTypeReference() ?: return
        val element = type.typeElement.let { (it as? KtNullableType)?.innerType ?: it }
        if (element is KtUserType && sinkOrHolder(element.spelled())) {
            report(type, "typealias ${typeAlias.name} = ${type.text}")
        }
    }

    // A sink's class subclassed, whose name then spells none: class Printing(p: Int, tag: String) :
    // android.util.LogPrinter(p, tag), then Printing(3, tag).println(token). A subclass of Thread is allowed: its
    // dumpStack is found by name.
    override fun visitSuperTypeListEntry(specifier: KtSuperTypeListEntry) {
        super.visitSuperTypeListEntry(specifier)
        val element = specifier.typeReference?.typeElement
        if (element is KtUserType && sink(element.spelled())) report(specifier)
    }

    // The name an expression spells: a.b.c for names joined by dots, a call by its callee's, each as it is read,
    // without backticks. Null for anything else.
    private fun KtExpression.spelled(): String? =
        when (this) {
            is KtNameReferenceExpression -> getReferencedName()
            is KtCallExpression -> calleeExpression?.spelled()
            is KtQualifiedExpression -> dotted(receiverExpression.spelled(), selectorExpression?.spelled())
            else -> null
        }

    // The name a type spells, a.b.C, as an expression's is read: without backticks or type arguments.
    private fun KtUserType.spelled(): String? {
        val outer = qualifier ?: return referencedName
        return dotted(outer.spelled(), referencedName)
    }

    private fun dotted(
        receiver: String?,
        selector: String?,
    ) = if (receiver == null || selector == null) null else "$receiver.$selector"

    // An element's own text, or an import's path, which leaves out the comment Kotlin binds to the end of its line.
    private fun report(
        element: KtElement,
        text: String = element.text,
    ) = report(CodeSmell(issue, Entity.from(element), "$text $MESSAGE"))

    private companion object {
        const val MESSAGE = "prints or logs: the app writes nothing to the device log"
        const val STACK_TRACE = "printStackTrace"

        // Sinks named alone, as when called or referenced with no receiver: kotlin.io's printers, Thread's static
        // dumpStack in a subclass of it, and android.util's LogPrinter, made.
        val alone = setOf("println", "print", "dumpStack", "LogPrinter")

        // Each sink by its short name and written out in full.
        val sinks =
            listOf("System.out", "System.err", "Thread.dumpStack").flatMap { listOf(it, "java.lang.$it") } +
                listOf("Log", "LogPrinter", "EventLog").flatMap { listOf(it, "android.util.$it") } +
                listOf("kotlin.io.print", "kotlin.io.println", "java.util.logging") + alone

        // Whether a name is a sink's, or a member reached through one.
        fun sink(name: String?) = name != null && sinks.any { name == it || name.startsWith("$it.") }

        // System and Thread, by their short names and written out: no sink themselves, but the classes that hold some.
        val holders = listOf("System", "Thread").flatMap { listOf(it, "java.lang.$it") }

        // Whether a name is a sink's, a member reached through one, or a class that holds one.
        fun sinkOrHolder(name: String?) = sink(name) || name in holders
    }
}
