package computer.telephone.feature.conversation

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.delete
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.ObserveChatRequest
import computer.telephone.core.client.ObserveTimelineRequest
import computer.telephone.core.client.SendRefusal
import computer.telephone.core.client.SendRequest
import computer.telephone.core.client.SendResponse
import computer.telephone.core.client.TimelineRow
import computer.telephone.core.client.foldRows
import computer.telephone.design.system.Tokens
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

// ConversationState is one chat as the core streams it. chat is the row its bar draws, null before its first update
// and once the chat is gone; rows is its newest page, null until the first snapshot, so the timeline's first frame is
// complete (RFC 6.4). failed is set once either stream has failed, and what they gave stays.
data class ConversationState(
    val chat: ChatRow? = null,
    val rows: List<TimelineRow>? = null,
    val failed: Boolean = false,
    val unsent: Unsent? = null,
) {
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
// and no saved state outside the process holds unsent words (the core owns drafts).
class ConversationViewModel(
    private val core: CoreAPI,
    private val chatKey: String,
) : ViewModel() {
    private val current = MutableStateFlow(ConversationState())

    // Set while a send waits on the core, so a second tap cannot send the same words twice.
    private var sending = false

    val state: StateFlow<ConversationState> = current.asStateFlow()

    val composer = TextFieldState()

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
                .observeTimelineRows(ObserveTimelineRequest(chatKey, limit = Tokens.Count.timelinePage))
                .catch { current.update { it.copy(failed = true) } }
                .collect { rows -> current.update { it.copy(rows = rows) } }
        }
    }

    // send hands the core the composer's words. A queued send takes them out of the field, leaving what was typed while
    // the core answered; a refused or unanswered one keeps them and says why.
    fun send() {
        if (sending) return
        sending = true
        val words = composer.text.toString()
        viewModelScope.launch {
            val unsent =
                try {
                    when (val answer = core.send(SendRequest(chatKey, words))) {
                        is SendResponse.Queued -> {
                            if (composer.text.startsWith(words)) composer.edit { delete(0, words.length) }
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

    fun clearUnsent() = current.update { it.copy(unsent = null) }
}
