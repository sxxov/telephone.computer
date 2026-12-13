package computer.telephone.feature.chats

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.InboxFilter
import computer.telephone.core.client.InboxRow
import computer.telephone.core.client.ObserveInboxRequest
import computer.telephone.core.client.foldRows
import computer.telephone.design.system.Tokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.launch

// ChatsState is the inbox as the core streams it. rows is null until the core's first snapshot, so the list's first
// frame is complete (RFC 6.4); failed is set once the stream has failed, and the rows it gave stay.
data class ChatsState(
    val rows: List<InboxRow>? = null,
    val failed: Boolean = false,
)

// ChatsViewModel holds the inbox: the rows after each update, in the core's order, as many as one page asks for. It
// observes from its creation until its owner clears it, so the core's subscription ends with the stack's Chats entry.
class ChatsViewModel(
    core: CoreAPI,
) : ViewModel() {
    private val current = MutableStateFlow(ChatsState())

    val state: StateFlow<ChatsState> = current.asStateFlow()

    init {
        viewModelScope.launch {
            core
                .observeInbox(ObserveInboxRequest(InboxFilter.ALL, limit = Tokens.Count.inboxPage))
                .foldRows()
                .flowOn(Dispatchers.Default)
                .catch { current.value = current.value.copy(failed = true) }
                .collect { rows -> current.value = current.value.copy(rows = rows) }
        }
    }
}
