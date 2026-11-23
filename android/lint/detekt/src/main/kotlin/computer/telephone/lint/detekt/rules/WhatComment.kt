package computer.telephone.lint.detekt.rules

import computer.telephone.lint.detekt.splitWords
import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.com.intellij.psi.PsiComment
import org.jetbrains.kotlin.com.intellij.psi.PsiElement
import org.jetbrains.kotlin.com.intellij.psi.PsiWhiteSpace
import org.jetbrains.kotlin.com.intellij.psi.util.PsiTreeUtil
import org.jetbrains.kotlin.psi.KtCallableDeclaration
import org.jetbrains.kotlin.psi.KtConstantExpression
import org.jetbrains.kotlin.psi.KtDeclaration
import org.jetbrains.kotlin.psi.KtEnumEntry
import org.jetbrains.kotlin.psi.KtLiteralStringTemplateEntry
import org.jetbrains.kotlin.psi.KtNamedDeclaration
import org.jetbrains.kotlin.psi.KtProperty
import org.jetbrains.kotlin.psi.KtStringTemplateExpression
import org.jetbrains.kotlin.psi.KtTypeAlias

// WhatComment: a comment on a declaration says why, never what the code already says (proposal 0029, rule 4). Two
// shapes are mechanical: a comment on a constant that restates a number or a quoted string its value writes, and one
// that only says the declaration's name and the words of its signature. A function's comment may name the numbers its
// body uses, as it says why they are what they are. No comment is required anywhere.
class WhatComment(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A comment says why, never what its declaration's code says.",
            Debt.FIVE_MINS,
        )

    override fun visitDeclaration(dcl: KtDeclaration) {
        super.visitDeclaration(dcl)
        val comments = collectLeadingComments(dcl)
        val text = comments.joinToString("\n") { it.text }
        val fault = describeRestatedValue(dcl, text) ?: describeRestatedSignature(dcl, text)
        val at = (dcl as? KtNamedDeclaration)?.let(Entity::atName) ?: Entity.from(dcl)
        if (fault != null) report(CodeSmell(issue, at, fault))
    }

    private companion object {
        val number = Regex("""(?<![\w.§-])\d[\d_]*(?:\.\d+)?\b""")
        val quoted = Regex(""""([^"\n]+)"""")

        // The words a comment may add to a name and its signature and still say nothing more.
        val filler =
            setOf(
                "a",
                "an",
                "the",
                "of",
                "to",
                "for",
                "and",
                "or",
                "with",
                "is",
                "it",
                "its",
                "this",
                "that",
                "by",
                "in",
                "on",
                "from",
                "as",
                "be",
                "are",
                "returns",
                "return",
                "given",
                "gets",
                "sets",
            )

        // The comments Kotlin binds to a declaration, which come first among its children, and its KDoc.
        fun collectLeadingComments(dcl: KtDeclaration): List<PsiComment> {
            val leading =
                generateSequence(dcl.firstChild, PsiElement::getNextSibling)
                    .takeWhile { it is PsiComment || it is PsiWhiteSpace }
                    .filterIsInstance<PsiComment>()
                    .toList()
            return listOfNotNull(dcl.docComment) + leading.filter { it != dcl.docComment }
        }

        fun describeRestatedValue(
            dcl: KtDeclaration,
            text: String,
        ): String? {
            val code = (dcl as? KtProperty)?.initializer ?: (dcl as? KtEnumEntry)?.initializerList ?: return null
            val numbers =
                PsiTreeUtil
                    .collectElementsOfType(code, KtConstantExpression::class.java)
                    .map { normalize(it.text) }
                    .toSet()
            val restated = number.findAll(text).map { it.value }.firstOrNull { normalize(it) in numbers }
            val strings =
                PsiTreeUtil
                    .collectElementsOfType(code, KtStringTemplateExpression::class.java)
                    .filter { !it.hasInterpolation() }
                    .map { template ->
                        template.entries.filterIsInstance<KtLiteralStringTemplateEntry>().joinToString("") { it.text }
                    }.toSet()
            val quote = quoted.findAll(text).map { "\"${it.groupValues[1]}\"" }.firstOrNull { it.trim('"') in strings }
            return (restated ?: quote)?.let {
                "the comment restates $it, which the code says: say why it is that, or delete the comment"
            }
        }

        // 1_000, 1000L and 1000.0f are one number. A hex literal keeps its digits, which an f may end.
        fun normalize(literal: String): String {
            val digits = literal.lowercase().replace("_", "").trimEnd('l', 'u')
            return if (digits.startsWith("0x")) digits else digits.trimEnd('f').removeSuffix(".0")
        }

        fun describeRestatedSignature(
            dcl: KtDeclaration,
            text: String,
        ): String? {
            val name = (dcl as? KtNamedDeclaration)?.name
            val words = Regex("""[A-Za-z][A-Za-z0-9]*""").findAll(text).map { it.value }.toList()
            if (name == null || words.firstOrNull() != name.trim('`')) return null
            val signature = splitWords(name).toMutableSet()
            val typed =
                listOfNotNull((dcl as? KtCallableDeclaration)?.typeReference, (dcl as? KtTypeAlias)?.getTypeReference())
            (dcl as? KtCallableDeclaration)?.valueParameters?.forEach { parameter ->
                signature += splitWords(parameter.name.orEmpty())
                parameter.typeReference?.let { signature += splitWords(it.text.replace(Regex("\\W"), " ")) }
            }
            typed.forEach { signature += splitWords(it.text.replace(Regex("\\W"), " ")) }
            val rest = words.drop(1).flatMap(::splitWords)
            return "the comment only restates $name and its signature: say why, or delete it"
                .takeIf { rest.all { it in filler || it in signature || it.removeSuffix("s") in signature } }
        }
    }
}
