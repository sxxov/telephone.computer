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
import org.jetbrains.kotlin.psi.KtCallableReferenceExpression
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtEscapeStringTemplateEntry
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtImportList
import org.jetbrains.kotlin.psi.KtLiteralStringTemplateEntry
import org.jetbrains.kotlin.psi.KtQualifiedExpression
import org.jetbrains.kotlin.psi.KtStringTemplateExpression
import org.jetbrains.kotlin.psi.KtSuperTypeListEntry
import org.jetbrains.kotlin.psi.KtTypeAlias
import java.io.File

// PrintOrLog: anywhere in the app, nothing prints or logs, so no secret or a message's text reaches logcat or a crash
// report (C21); the app has no logger that keeps them out. It finds each import, call and reference of a sink: println,
// print, dumpStack, trace, TimingLogger and ProcessBuilder on their own, printStackTrace, exec, execv and execve on any
// receiver, and any expression that names a sink (System.out, System.err, Thread.dumpStack, kotlin.io's printers,
// android.util's Log, LogPrinter, EventLog and TimingLogger, java.util.logging, android.os's Trace and
// androidx.tracing, whose sections a trace read off the device names, and FileDescriptor.out and .err and
// ParcelFileDescriptor's fromFd and adoptFd, which reach standard output and error, as does a string that holds their
// path; both reach logcat once the core is loaded, since gomobile redirects them; and Runtime's exec,
// android.system.Os's execv and execve, and ProcessBuilder, whose process may write to the log itself), by its short
// name or written out, however it is used. It finds a sink's class renamed too, by an import, a typealias or a
// subclass, since a call through the new name spells no sink. A method named print on a value is not banned, as on iOS.
// It reads names, not types: style>ForbiddenMethodCall would match by type, but it needs type resolution, and the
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

    // println(...) and `println`(...) on their own, and printStackTrace() and exec(...) on anything, a runtime held in
    // a value too. In a qualified expression a call is that expression's: kotlin.io.println(...) and
    // LogPrinter(...).println(...) are one finding each, and printer.print(...) is a method of the printer's.
    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.spell() ?: return
        if (name in anyReceiver || (name in alone && expression.parent !is KtQualifiedExpression)) report(expression)
    }

    // Log.d(...), System.out and android.util.EventLog.writeEvent(...), called, passed or kept in a value: one finding,
    // at the longest expression whose name starts with a sink's.
    override fun visitQualifiedExpression(expression: KtQualifiedExpression) {
        super.visitQualifiedExpression(expression)
        val outer = expression.parent as? KtQualifiedExpression
        val longer = outer != null && outer.receiverExpression == expression && isSink(outer.spell())
        if (isSink(expression.spell()) && !longer) report(expression)
    }

    // ::println, Log::d, Thread::dumpStack, failure::printStackTrace and runtime::exec, passed where a function goes. A
    // qualified receiver that names a sink is the finding instead: System.out::println is System.out's.
    override fun visitCallableReferenceExpression(expression: KtCallableReferenceExpression) {
        super.visitCallableReferenceExpression(expression)
        val name = expression.callableReference.getReferencedName()
        val on = expression.receiverExpression
        val receiver = on?.spell()
        val found = on is KtQualifiedExpression && isSink(receiver)
        val named = if (on == null) name in alone else receiver != null && !found && isSink("$receiver.$name")
        if (name in anyReceiver || named) report(expression)
    }

    // An import of a sink or of anything under one, renamed or not: import android.util.Log as Logcat, import
    // java.util.logging.*. Its names are not visited again as expressions. An import that renames a holder: Kotlin
    // imports System and Thread by default, so an import of either only renames it, as import java.lang.System as
    // Platform does; java.io.FileDescriptor and android.os.ParcelFileDescriptor are renamed by as alone.
    override fun visitImportList(importList: KtImportList) {
        importList.imports
            .filter { isSink(it.importedFqName?.asString()) || renames(it) }
            .forEach { report(it, "import ${it.importPath}") }
    }

    private fun renames(import: KtImportDirective): Boolean {
        val name = import.importedFqName?.asString()
        return name in holders && (import.aliasName != null || name?.startsWith("java.lang.") == true)
    }

    // A typealias of a sink's class, whose name then spells none: typealias L = android.util.Log, then L.d(...).
    override fun visitTypeAlias(typeAlias: KtTypeAlias) {
        super.visitTypeAlias(typeAlias)
        val type = typeAlias.getTypeReference() ?: return
        if (isSinkOrHolder(type.spell())) {
            report(type, "typealias ${typeAlias.name} = ${type.text}")
        }
    }

    // A sink's class subclassed, whose name then spells none: class Printing(p: Int, tag: String) :
    // android.util.LogPrinter(p, tag), then Printing(3, tag).println(token). A subclass of Thread is allowed: its
    // dumpStack is found by name.
    override fun visitSuperTypeListEntry(specifier: KtSuperTypeListEntry) {
        super.visitSuperTypeListEntry(specifier)
        if (isSink(specifier.typeReference?.spell())) report(specifier)
    }

    // A string that holds the path of standard output or error, "/dev/stderr" or "/proc/self/fd/2", which a file opened
    // by name writes to. Its escapes are read as what they stand for, and a template's expression as no character a
    // path holds, so "/proc/$pid/fd/2" is one too, and "/dev/fd/$number" is not.
    override fun visitStringTemplateExpression(expression: KtStringTemplateExpression) {
        super.visitStringTemplateExpression(expression)
        if (streams.containsMatchIn(expression.readPath())) report(expression)
    }

    // An element's own text, or an import's path, which leaves out the comment Kotlin binds to the end of its line.
    private fun report(
        element: KtElement,
        text: String = element.text,
    ) = report(CodeSmell(issue, Entity.from(element), "$text $MESSAGE"))

    private companion object {
        const val MESSAGE = "prints or logs: the app writes nothing to the device log"

        // Sinks called or referenced on any receiver, or none: a throwable's printStackTrace, Runtime's exec, which a
        // runtime held in a value or given by with(...) makes too, and android.system.Os's execv and execve, which
        // replace the app's process with a program that may write to the log.
        val anyReceiver = setOf("printStackTrace", "exec", "execv", "execve")

        // Sinks named alone, as when called or referenced with no receiver: kotlin.io's printers, Thread's static
        // dumpStack in a subclass of it, the trace of Compose's ui.util and of androidx.tracing, and android.util's
        // LogPrinter and TimingLogger and java.lang's ProcessBuilder, made. A value of one of these names, called, is
        // one too.
        val alone = setOf("println", "print", "dumpStack", "trace", "LogPrinter", "TimingLogger", "ProcessBuilder")

        // Each sink by its short name and written out in full.
        val sinks =
            listOf("System.out", "System.err", "Thread.dumpStack").flatMap { listOf(it, "java.lang.$it") } +
                listOf("Log", "LogPrinter", "EventLog", "TimingLogger").flatMap { listOf(it, "android.util.$it") } +
                listOf("FileDescriptor.out", "FileDescriptor.err").flatMap { listOf(it, "java.io.$it") } +
                listOf("ParcelFileDescriptor.fromFd", "ParcelFileDescriptor.adoptFd").flatMap {
                    listOf(it, "android.os.$it")
                } +
                listOf("Trace", "android.os.Trace", "androidx.tracing", "androidx.compose.ui.util.trace") +
                listOf("kotlin.io.print", "kotlin.io.println", "java.util.logging", "java.lang.ProcessBuilder") + alone

        // Whether a name is a sink's, or a member reached through one.
        fun isSink(name: String?) = name != null && sinks.any { name == it || name.startsWith("$it.") }

        // System, Thread, FileDescriptor and ParcelFileDescriptor, by their short names and written out: no sink
        // themselves, but the classes that hold some.
        val holders =
            listOf("System", "Thread").flatMap { listOf(it, "java.lang.$it") } +
                listOf("FileDescriptor", "java.io.FileDescriptor") +
                listOf("ParcelFileDescriptor", "android.os.ParcelFileDescriptor")

        // Whether a name is a sink's, a member reached through one, or a class that holds one.
        fun isSinkOrHolder(name: String?) = isSink(name) || name in holders

        // The paths of standard output and error: by name, by number under /dev/fd, and by number under any
        // process's or thread's /proc folder, this one's or not. Each from / or from the working directory, which is
        // / for an app, so dev/stderr is one too.
        val streams = Regex("\\bdev/std(?:out|err)|\\bdev/fd/[12](?![0-9])|\\bproc/(?:[^/]*/)+fd/[12](?![0-9])")

        // What a string holds, as a path: its text, its escapes as what they stand for, and each template's
        // expression as a character no path holds, with // and /./ made one slash and each /x/.. dropped, as a file
        // opened by name reads them.
        fun KtStringTemplateExpression.readPath(): String {
            val text =
                entries.joinToString("") {
                    when (it) {
                        is KtLiteralStringTemplateEntry -> it.text
                        is KtEscapeStringTemplateEntry -> it.unescapedValue
                        else -> "\u0000"
                    }
                }
            return File(text).normalize().path
        }
    }
}
