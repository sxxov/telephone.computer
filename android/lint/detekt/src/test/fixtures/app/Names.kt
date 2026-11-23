package computer.telephone.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.junit.Test

// VerbFirst over app, where every module's rules apply: a function's first word is a verb from tools/lint/verbs.txt.
fun loadChats() = Unit

fun chats() = Unit // want "^VerbFirst: chats does not begin with a verb from tools/lint/verbs.txt"

fun getChats() = Unit // want "^VerbFirst: getChats begins with .get., which names no action"

fun chatOf(id: String) = id // want "^VerbFirst: chatOf is a bare xOf"

fun isOpen(): Boolean = true

fun isMuted(level: Int) = level > 0

fun hasDraft() = "draft" // want "^VerbFirst: hasDraft begins with .has., which asks a yes/no question"

fun opens(text: String): Boolean = text.isEmpty()

fun closes(text: String) = text.isEmpty() // want "^VerbFirst: closes begins with .closes., which asks"

val chatter = { 1 } // want "^VerbFirst: chatter does not begin with a verb"

val isQuiet = { true }

// A var is a slot its owner fills, named for the event.
var onOpen: () -> Unit = {}

// Kept names are pinned to their file: BotIntent is kept in core/bridge, not here.
fun BotIntent() = Unit // want "^VerbFirst: BotIntent does not begin with a verb"

class Chat(
    private val title: String,
) {
    fun title() = title

    fun summary(): String = "$title!" // want "^VerbFirst: summary does not begin with a verb"

    fun Chat.titleOf() = title // want "^VerbFirst: titleOf does not begin with a verb"

    override fun toString() = title

    operator fun get(index: Int) = title[index]
}

fun Chat(
    title: String,
    unread: Int,
): Chat = Chat("$title $unread")

interface Store {
    fun rows(): List<String> // want "^VerbFirst: rows does not begin with a verb"

    fun readRows(): List<String>
}

@Composable
fun ChatRow() = Unit

fun Modifier.shimmer(): Modifier = this

class ChatTest {
    @Test
    fun aChatOpensOnATap() = Unit

    private fun helper() = Unit // want "^VerbFirst: helper does not begin with a verb"
}

fun main() {
    fun local() = Unit // want "^VerbFirst: local does not begin with a verb"
    local()
}
