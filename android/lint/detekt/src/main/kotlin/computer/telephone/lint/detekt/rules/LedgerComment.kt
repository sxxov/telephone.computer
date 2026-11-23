package computer.telephone.lint.detekt.rules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.com.intellij.psi.PsiComment
import org.jetbrains.kotlin.com.intellij.psi.util.PsiTreeUtil
import org.jetbrains.kotlin.psi.KtFile

// LedgerComment: a comment holds no ticket id and no note of where work stands, which go stale in code and belong in
// the ticket (proposal 0029, rule 4). A bare citation of a locked decision, C12 or RFC 9.2, is no ticket and stays.
// "For now" and "waits for" alone are left out: in this tree they say what a message or a test does.
class LedgerComment(
    config: Config,
) : Rule(config) {
    override val issue =
        Issue(
            javaClass.simpleName,
            Severity.Style,
            "A comment holds no ticket id or status note: those belong in the ticket.",
            Debt.FIVE_MINS,
        )

    override fun visitKtFile(file: KtFile) {
        super.visitKtFile(file)
        for (comment in PsiTreeUtil.collectElementsOfType(file, PsiComment::class.java)) {
            val fault = describeFault(comment.text) ?: continue
            report(CodeSmell(issue, Entity.from(comment), fault))
        }
    }

    private companion object {
        // A ticket is a board's prefix, V and its version, O, ME or AP, then a dash and its number. A product spec
        // item, such as CH-4, is a citation of docs/product.md and stays, as C12 does.
        val ticket = Regex("""\b(?:V\d+|O|ME|AP)-\d+\b""")
        val statuses =
            listOf(
                Regex("""\bnot (?:yet )?(?:built|implemented|wired)\b""", RegexOption.IGNORE_CASE),
                Regex("""\b(?:has|have|is|are) yet to\b""", RegexOption.IGNORE_CASE),
                Regex("""\bwaits? (?:for|on) (?:the owner|proposal|a ruling|\w+'s ruling)""", RegexOption.IGNORE_CASE),
            )

        // A marker and what follows it on its line, as // TODO(x): or /* FIXME */ write it.
        val marker = Regex("""^[/*\s]*(?:TODO|FIXME)\b(?:\([^)]*\))?:?([^\n]*)""", RegexOption.MULTILINE)

        fun describeFault(text: String): String? {
            val id = ticket.find(text)?.value
            val status = statuses.firstNotNullOfOrNull { it.find(text) }?.value
            val reasonless =
                marker.findAll(text).any {
                    it.groupValues[1]
                        .trim()
                        .trimEnd('*', '/')
                        .isBlank()
                }
            return when {
                id != null -> "$id is a ticket id: say why in words, and keep the id in the ticket"
                status != null -> "\"$status\" notes a status: it goes stale here, so it belongs in the ticket"
                reasonless -> "a TODO or FIXME without a reason: say what is wrong and why it waits"
                else -> null
            }
        }
    }
}
