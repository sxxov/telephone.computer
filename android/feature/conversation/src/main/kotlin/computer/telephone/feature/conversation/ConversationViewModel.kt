package computer.telephone.feature.conversation

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.delete
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import computer.telephone.core.client.AskRequest
import computer.telephone.core.client.AskResponse
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.ObserveChatRequest
import computer.telephone.core.client.ObserveTimelineRequest
import computer.telephone.core.client.ReplyOption
import computer.telephone.core.client.SendRefusal
import computer.telephone.core.client.SendRequest
import computer.telephone.core.client.SendResponse
import computer.telephone.core.client.TimelineRow
import computer.telephone.core.client.foldRows
import computer.telephone.design.system.Tokens
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

// ConversationState is one chat as the core streams it. chat is the row its bar draws, null before its first update
// and once the chat is gone; rows is its newest page, null until the first snapshot, so the timeline's first frame is
// complete (RFC 6.4). failed is set once either stream has failed, and what they gave stays. reply is the reply the
// person is making to a message with suggestions (SU-3), and asked what the reply sheet's Ask has answered for its
// newest words; the message's own options stay on its row.
data class ConversationState(
    val chat: ChatRow? = null,
    val rows: List<TimelineRow>? = null,
    val failed: Boolean = false,
    val unsent: Unsent? = null,
    val reply: Reply? = null,
    val asked: Asked = Asked.Idle,
) {
    // The row of the message replied to.
    val replyRow: TimelineRow?
        get() = reply?.let { replied -> rows?.firstOrNull { it.key == replied.key } }

    // The options the reply sheet shows: Ask's for words that rest, else the row's own; null while they arrive.
    val replyOptions: List<ReplyOption>?
        get() =
            when (asked) {
                Asked.Asking -> null
                is Asked.Answered -> asked.options
                Asked.Idle -> (replyRow?.suggestions as? TimelineRow.Suggestions.Ready)?.options
            }

    // The key of the row whose reply sheet is open, which its cell draws as a plain bubble while the sheet takes over
    // from its suggestion group (SU-3); null while no sheet is open, the strip included.
    val sheetKey: String?
        get() = reply?.takeIf { it.shown == Reply.Shown.SHEET }?.key

    // How many options the strip counts: the sheet's.
    val replyCount: Int
        get() = replyOptions?.size ?: 0

    // What the conversation's foot shows, from what the source allows in this chat.
    val foot: Foot
        get() =
            when {
                chat == null -> Foot.Waiting
                !chat.capabilities.send -> Foot.ReadOnly
                else -> Foot.Composer(attach = chat.capabilities.attach)
            }
}

// Foot is what sits under the timeline.
sealed interface Foot {
    // The chat's row is not in yet, so what the source allows is unknown.
    data object Waiting : Foot

    // The composer, with Attach while the source takes files here.
    data class Composer(
        val attach: Boolean,
    ) : Foot

    // The source takes no message from this account here.
    data object ReadOnly : Foot
}

// Reply is a reply to a message with suggestions: its row's key, and whether its sheet shows or has shrunk into the
// strip.
data class Reply(
    val key: String,
    val shown: Shown,
) {
    enum class Shown { SHEET, STRIP }
}

// Asked is where the reply sheet's Ask stands for its newest words.
sealed interface Asked {
    // There are no words to ask with, or their ask failed or was refused: the sheet shows the row's own options.
    data object Idle : Asked

    // The words rested, and the core has not answered yet: the sheet's slots are arriving.
    data object Asking : Asked

    // The core's options for the words.
    data class Answered(
        val options: List<ReplyOption>,
    ) : Asked
}

// Unsent is why the last send wrote nothing, until the person has read it.
sealed interface Unsent {
    // The core refused it, for the reason it gives.
    data class Refused(
        val reason: SendRefusal,
    ) : Unsent

    // The core did not answer.
    data object Failed : Unsent
}

// ConversationViewModel holds one chat: its row and its newest page of messages, observed from its creation until its
// owner clears it, so both of the core's subscriptions end with the stack's entry for the chat (RFC 6.3). The window
// never moves here: it is the newest page, which a send or an arrival changes in place. It holds the composer's words
// until a send takes them, so a refused send keeps them, as on iOS. They live in memory alone: a rotation keeps them,
// and no saved state outside the process holds unsent words (the core owns drafts). decoding is where the timeline's
// updates are decoded; a test passes its own dispatcher, so no thread of the model's outlives the test.
class ConversationViewModel(
    private val core: CoreAPI,
    private val chatKey: String,
    private val decoding: CoroutineDispatcher = Dispatchers.Default,
) : ViewModel() {
    private val current = MutableStateFlow(ConversationState())

    // Set while a send waits on the core, so a second tap cannot send the same words twice.
    private var sending = false

    // The words a tap on an option last put in the composer, which a tap on another may replace (SU-5).
    private var inserted: String? = null

    // The Ask under way for the newest words, which newer words cancel.
    private var asking: Job? = null

    val state: StateFlow<ConversationState> = current.asStateFlow()

    val composer = TextFieldState()

    // The reply sheet's Ask words. Once they rest for Motion.askPause, Ask asks the core for options from them.
    val ask: TextFieldState = TextFieldState()

    init {
        viewModelScope.launch {
            core
                .observeChat(ObserveChatRequest(chatKey))
                .foldRows()
                .catch { current.update { it.copy(failed = true) } }
                .collect { rows -> current.update { it.copy(chat = rows.firstOrNull()) } }
        }
        viewModelScope.launch {
            core
                .observeTimelineRows(ObserveTimelineRequest(chatKey, limit = Tokens.Count.timelinePage), decoding)
                .catch { current.update { it.copy(failed = true) } }
                .collect { rows -> takeRows(rows) }
        }
        viewModelScope.launch {
            snapshotFlow { ask.text.toString() }.collect { words -> startAsking(words) }
        }
    }

    // send hands the core the composer's words, as the reply to the message the strip or sheet shows, if any. A
    // queued send takes them out of the field, leaving what was typed while the core answered, and ends the reply; a
    // refused or unanswered one keeps them and the reply, and says why.
    fun send() {
        val words = composer.text.toString()
        val replyTo = current.value.reply?.key ?: ""
        submit(words, replyTo) {
            if (composer.text.startsWith(words)) composer.edit { delete(0, words.length) }
        }
    }

    fun clearUnsent() = current.update { it.copy(unsent = null) }

    // sendOption sends an option's words from its own Send, the reply to the message whose row has key only while the
    // strip or sheet shows that reply, and leaves the composer's words as they are.
    fun sendOption(
        words: String,
        key: String,
    ) = submit(words, if (current.value.reply?.key == key) key else "") {}

    // insert puts an option's words in the composer, replacing what is there only when it is empty or holds the words
    // of an earlier tap: words the person typed stay (SU-5). Nothing is sent.
    fun insert(words: String) {
        val typed = composer.text.toString()
        if (typed.isNotEmpty() && typed != inserted) return
        composer.setTextAndPlaceCursorAtEnd(words)
        inserted = words
    }

    // openReply opens the reply sheet on the message whose row has key, with an empty Ask.
    fun openReply(key: String) {
        if (current.value.reply?.key != key) endReply()
        current.update { it.copy(reply = Reply(key, Reply.Shown.SHEET)) }
    }

    // showReply shows the reply as its sheet, or shrinks the sheet into the strip.
    fun showReply(shown: Reply.Shown) = current.update { it.copy(reply = it.reply?.copy(shown = shown)) }

    // endReply ends the reply: the strip's Close, a queued send, or its row losing its suggestions or leaving the
    // window.
    fun endReply() {
        asking?.cancel()
        current.update { it.copy(reply = null, asked = Asked.Idle) }
        ask.clearText()
    }

    // submit hands the core words to send, as the reply to the row whose key is replyTo (empty for none), guarded so a
    // second tap cannot send while it answers. Once they are queued it runs queued and ends the reply.
    private fun submit(
        words: String,
        replyTo: String,
        queued: () -> Unit,
    ) {
        if (sending) return
        sending = true
        viewModelScope.launch {
            val unsent =
                try {
                    when (val answer = core.send(SendRequest(chatKey, words, replyTo))) {
                        is SendResponse.Queued -> {
                            queued()
                            endReply()
                            null
                        }

                        is SendResponse.Refused -> {
                            Unsent.Refused(answer.reason)
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (expected: Exception) {
                    // The binding throws the core's error as a plain Exception, so a failed Send has no narrower type.
                    Unsent.Failed
                } finally {
                    sending = false
                }
            current.update { it.copy(unsent = unsent) }
        }
    }

    // startAsking asks again for the newest Ask words, once they rest for Motion.askPause: newer words cancel the wait,
    // and an answer for words that are no longer the newest is dropped. Empty words show the row's own options again.
    private fun startAsking(words: String) {
        asking?.cancel()
        val key = current.value.reply?.key
        if (key == null || words.isBlank()) {
            current.update { it.copy(asked = Asked.Idle) }
            return
        }
        asking =
            viewModelScope.launch {
                delay(Tokens.Motion.askPause)
                current.update { it.copy(asked = Asked.Asking) }
                val answer =
                    try {
                        core.ask(AskRequest(chatKey, key, words = words))
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (expected: Exception) {
                        // As Send's: the binding throws the core's error as a plain Exception.
                        null
                    }
                if (ask.text.toString() != words || current.value.reply?.key != key) return@launch
                // The row's own options stand for anything but options: a Space with no AI or a chat it no longer
                // holds leaves Ask nothing of its own, and a failure is no reason to hide what the row has.
                val asked = (answer as? AskResponse.Options)?.let { Asked.Answered(it.options) } ?: Asked.Idle
                current.update { it.copy(asked = asked) }
            }
    }

    // takeRows holds the timeline's newest rows, and in the same state ends the reply once its row has lost its
    // suggestions or left the window (SU-5, C12), so no state shows a reply to a row without them.
    private fun takeRows(rows: List<TimelineRow>) {
        val before = current.value.reply
        current.update { state ->
            val kept = state.reply?.takeIf { reply -> rows.any { it.key == reply.key && it.suggestions != null } }
            when (kept) {
                state.reply -> state.copy(rows = rows)
                else -> state.copy(rows = rows, reply = null, asked = Asked.Idle)
            }
        }
        if (before != null && current.value.reply == null) endReply()
    }
}
