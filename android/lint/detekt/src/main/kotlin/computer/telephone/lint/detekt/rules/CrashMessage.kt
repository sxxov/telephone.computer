package computer.telephone.lint.detekt.rules

import computer.telephone.lint.detekt.spell
import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.com.intellij.psi.PsiComment
import org.jetbrains.kotlin.com.intellij.psi.PsiElement
import org.jetbrains.kotlin.lexer.KtTokens
import org.jetbrains.kotlin.psi.KtBinaryExpression
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtCallableReferenceExpression
import org.jetbrains.kotlin.psi.KtClass
import org.jetbrains.kotlin.psi.KtClassOrObject
import org.jetbrains.kotlin.psi.KtDeclaration
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtExpression
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtLambdaExpression
import org.jetbrains.kotlin.psi.KtNamedDeclaration
import org.jetbrains.kotlin.psi.KtNamedFunction
import org.jetbrains.kotlin.psi.KtProperty
import org.jetbrains.kotlin.psi.KtQualifiedExpression
import org.jetbrains.kotlin.psi.KtSecondaryConstructor
import org.jetbrains.kotlin.psi.KtStringTemplateExpression
import org.jetbrains.kotlin.psi.KtSuperTypeCallEntry
import org.jetbrains.kotlin.psi.KtTypeAlias
import org.jetbrains.kotlin.psi.KtValueArgument
import org.jetbrains.kotlin.psi.ValueArgument

// CrashMessage: anywhere in the app, a crash's message is fixed text, so no secret or a message's text reaches a crash
// report or the stack trace logcat prints (C21), as on iOS. A message error, TODO, Objects.requireNonNull or the lazy
// message of check, require, checkNotNull, requireNotNull or assert takes is a string literal with no template, or a
// lambda that returns one; error, TODO and a throwable's constructor are not passed as functions. A throwable's message
// is built with no template, concatenation or format: in its constructor's arguments, its subclass's supertype or
// super(...) and this(...), and its message or toString override, which is a literal. A throwable is no data class,
// whose toString prints every property. It reads names, not types, as PrintOrLog does: a throwable is a class whose
// name ends in Throwable, Exception or Error, so a throwable renamed by an import, a typealias or a subclass to any
// other name is a finding too. Without types, a message held in a value is not seen: the name passed to
// IllegalStateException(...) may be its cause.
class CrashMessage(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Security,
            "A crash's message is fixed text, so no secret or raw content reaches a crash report.",
            Debt.FIVE_MINS,
        )

    // error(...), check(...) { ... } and the rest, on their own, through kotlin, or Objects' requireNonNull: each
    // message a literal. A method of that name on a value is not one. A throwable's constructor builds no message.
    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.spell() ?: return
        val on = expression.spellReceiver()
        val first = messageAt[name]
        if (first != null && on in owners.getOrDefault(name, kotlin)) {
            val given = expression.valueArguments.filterIndexed { index, argument -> isMessage(argument, index, first) }
            given.filterNot { isLiteral(it.getArgumentExpression()) }.forEach { report(it) }
        } else if (isThrowable(name) || isThrowable(on)) {
            reportBuilt(expression.valueArguments)
        }
    }

    // ::error and ::TODO, and a throwable's constructor, ::IllegalStateException, passed where a function goes, make a
    // message of whatever they are given. Throwable::message reads one.
    override fun visitCallableReferenceExpression(expression: KtCallableReferenceExpression) {
        super.visitCallableReferenceExpression(expression)
        val name = expression.callableReference.getReferencedName()
        if (isThrowable(name) || (expression.receiverExpression == null && messageAt[name] == 0)) report(expression)
    }

    // class SessionException(token: String) : Exception("session $token").
    override fun visitSuperTypeCallEntry(call: KtSuperTypeCallEntry) {
        super.visitSuperTypeCallEntry(call)
        if (isThrowable(call.typeReference?.spell())) reportBuilt(call.valueArguments)
    }

    // constructor(token: String) : super("session $token"), or this(...), in a throwable's class.
    override fun visitSecondaryConstructor(constructor: KtSecondaryConstructor) {
        super.visitSecondaryConstructor(constructor)
        val call = constructor.getDelegationCallOrNull() ?: return
        if (isThrowable(constructor.getContainingClassOrObject())) reportBuilt(call.valueArguments)
    }

    // A throwable's class: no data class, a name that says it is one, and a message or toString that is a literal. An
    // object's message is fixed where it is made, so its name may be any.
    override fun visitClassOrObject(classOrObject: KtClassOrObject) {
        super.visitClassOrObject(classOrObject)
        if (!isThrowable(classOrObject)) return
        val name = classOrObject.name
        if (classOrObject is KtClass && classOrObject.isData()) {
            report(classOrObject, "data class $name")
        } else if (classOrObject is KtClass && !isThrowable(name)) {
            report(classOrObject, "class $name")
        }
        classOrObject.declarations
            .filter { it.name in messages && !isLiteral(findBody(it)) }
            .forEach { report(it, "${if (it is KtProperty) "val" else "fun"} ${it.name}") }
    }

    // import java.lang.IllegalStateException as Failure, whose calls then spell no throwable, and import kotlin.error
    // as fail, whose calls spell no function that takes a message.
    override fun visitImportDirective(importDirective: KtImportDirective) {
        super.visitImportDirective(importDirective)
        val alias = importDirective.aliasName ?: return
        val name = importDirective.importedFqName?.asString() ?: return
        if ((isThrowable(name) && !isThrowable(alias)) || name.substringAfterLast('.') in messageAt) {
            report(importDirective, "import ${importDirective.importPath}")
        }
    }

    // typealias Failure = IllegalStateException, likewise.
    override fun visitTypeAlias(typeAlias: KtTypeAlias) {
        super.visitTypeAlias(typeAlias)
        val type = typeAlias.getTypeReference() ?: return
        if (isThrowable(type.spell()) && !isThrowable(typeAlias.name)) {
            report(type, "typealias ${typeAlias.name} = ${type.text}")
        }
    }

    // Each message built within a call's arguments, outermost first: a template with an expression, a concatenation of
    // strings, or a format.
    private fun reportBuilt(arguments: List<ValueArgument>) =
        arguments.mapNotNull { it.getArgumentExpression() }.forEach(::reportBuilt)

    private fun reportBuilt(element: PsiElement) {
        if (element is KtExpression && isBuilt(element)) report(element) else element.children.forEach(::reportBuilt)
    }

    // An element's code without its comments, on one line, as findings.txt holds it; or, for a declaration, the words
    // that name it, at its name, which leave out its body and the comments above it.
    private fun report(
        element: KtElement,
        text: String = element.stripComments().replace(space, " "),
    ) {
        val at = if (element is KtNamedDeclaration) Entity.atName(element) else Entity.from(element)
        report(CodeSmell(issue, at, "$text $MESSAGE"))
    }

    private companion object {
        const val MESSAGE =
            "may put a value in a crash's message, which is fixed text, so no field reaches a crash report"
        val space = Regex("\\s+")

        // Each function that takes a message, at the index of its first message argument.
        val messageAt =
            mapOf("error" to 0, "TODO" to 0, "requireNonNull" to 1) +
                listOf("check", "require", "checkNotNull", "requireNotNull", "assert").associateWith { 1 }

        // The names a message argument takes.
        val messageNames = setOf("message", "lazyMessage", "reason")

        // What a function that takes a message is called on: nothing, or the package or class that declares it.
        val kotlin = setOf("", "kotlin")
        val owners = mapOf("requireNonNull" to setOf("", "Objects", "java.util.Objects"))

        // The endings of a throwable's name, as Throwable's own and its subclasses' are: Exception, and Error, as
        // InternalError and OutOfMemoryError are, whose names say no more.
        val throwables = listOf("Throwable", "Exception", "Error")

        // A throwable's members that give its message, and its toString, which the stack trace prints.
        val messages = setOf("message", "localizedMessage", "getMessage", "getLocalizedMessage", "toString")

        // The receiver a call is made on, spelled: "" for a call on its own, null for one on a value no name spells.
        fun KtCallExpression.spellReceiver(): String? {
            val qualified = parent as? KtQualifiedExpression
            if (qualified == null || qualified.selectorExpression != this) return ""
            return qualified.receiverExpression.spell()
        }

        // Whether an argument is a message: named as one, or at or after the function's first message.
        fun isMessage(
            argument: KtValueArgument,
            index: Int,
            first: Int,
        ): Boolean {
            val named = argument.getArgumentName()?.asName?.asString() ?: return index >= first
            return named in messageNames
        }

        fun isBuilt(expression: KtExpression): Boolean =
            when (expression) {
                is KtStringTemplateExpression -> expression.hasInterpolation()
                is KtBinaryExpression -> isConcatenation(expression)
                is KtQualifiedExpression -> expression.selectorExpression?.spell() == "format"
                else -> false
            }

        fun isConcatenation(expression: KtExpression?): Boolean =
            expression is KtBinaryExpression &&
                expression.operationToken == KtTokens.PLUS &&
                listOf(
                    expression.left,
                    expression.right,
                ).any { it is KtStringTemplateExpression || isConcatenation(it) }

        // Whether an expression is a string literal with no template, or a lambda whose one statement is one.
        fun isLiteral(expression: KtExpression?): Boolean =
            when (expression) {
                is KtStringTemplateExpression -> !expression.hasInterpolation()
                is KtLambdaExpression -> isLiteral(expression.bodyExpression?.statements?.singleOrNull())
                else -> false
            }

        // What a declaration gives: a property's initializer or getter, a function's body expression.
        fun findBody(declaration: KtDeclaration): KtExpression? =
            when (declaration) {
                is KtProperty -> declaration.initializer ?: declaration.getter?.bodyExpression
                is KtNamedFunction -> declaration.bodyExpression
                else -> null
            }

        fun isThrowable(classOrObject: KtClassOrObject?): Boolean =
            classOrObject?.superTypeListEntries.orEmpty().any { isThrowable(it.typeReference?.spell()) }

        // Whether a name, in full or not, is a throwable's: its last part a type's, with a throwable's ending.
        fun isThrowable(name: String?): Boolean {
            val last = name?.substringAfterLast('.') ?: return false
            return last.firstOrNull()?.isUpperCase() == true && throwables.any { last.endsWith(it) }
        }

        // An element's code without its comments.
        fun PsiElement.stripComments(): String =
            when {
                this is PsiComment -> ""
                firstChild == null -> text
                else -> generateSequence(firstChild) { it.nextSibling }.joinToString("") { it.stripComments() }
            }
    }
}
