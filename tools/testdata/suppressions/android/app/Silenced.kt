@file:Suppress ("CrashMessage") // want "a @Suppress annotation \(Kotlin, detekt and ktlint obey it\) switches rules off"

package computer.telephone.app

// Each way to silence our own rules that detekt 1.23.8 obeys, each marked at the line its annotation's name is on: by
// the rule's name, its rule set's, all, a prefix, and with space, a line break or a comment before the parenthesis.
class Silenced(
    private val token: String,
) {
    @Suppress("PrintOrLog") // want "a @Suppress annotation"
    fun byRule() = println(token)

    @Suppress("telephone") // want "a @Suppress annotation"
    fun byRuleSet() = println(token)

    @Suppress("all") // want "a @Suppress annotation"
    fun byAll() = println(token)

    @Suppress("detekt:PrintOrLog", "telephone.CrashMessage") // want "a @Suppress annotation"
    fun byPrefix() = error("session $token")

    @SuppressWarnings("PrintOrLog") // want "a @SuppressWarnings annotation"
    fun byWarnings() = println(token)

    @Suppress ("PrintOrLog") // want "a @Suppress annotation"
    fun bySpace() = println(token)

    @SuppressWarnings	("PrintOrLog") // want "a @SuppressWarnings annotation"
    fun byTab() = println(token)

    @Suppress/* a comment */("PrintOrLog") // want "a @Suppress annotation"
    fun byComment() = println(token)

    @Suppress // want "a @Suppress annotation"
    ("PrintOrLog")
    fun byLineBreak() = println(token)

    @Suppress /* // want "a @Suppress annotation"
    */ ("PrintOrLog")
    fun byCommentOnLines() = println(token)

    // Suppress or SuppressWarnings named in prose, with no parenthesis after them, switches nothing off.
    fun prints() = token
}
