package computer.telephone.feature.chats

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.InboxPreview
import computer.telephone.core.client.InboxRow
import computer.telephone.design.system.CalloutAction
import computer.telephone.design.system.EmptyState
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.Symbols
import computer.telephone.design.system.TelephoneTheme
import java.time.Instant

// ChatsScreen is the list of chats from the core, every network merged: each chat's title, in the core's order. A tap
// hands the chat's key to onOpen, which pushes its conversation on the stack that owns the path. With no chat at all,
// it offers to link a chat app, which onLink does: the stack's way to the link screens.
@Composable
fun ChatsScreen(
    model: ChatsViewModel,
    onOpen: (chatKey: String) -> Unit,
    onLink: () -> Unit,
) {
    val state by model.state.collectAsState()
    ChatsScreen(state, onOpen, onLink)
}

// The list scrolls under the bars, edge to edge, and its content starts and ends clear of them. Until the first
// snapshot it draws no row; once the stream fails, the rows it gave stay under the failure.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatsScreen(
    state: ChatsState,
    onOpen: (chatKey: String) -> Unit,
    onLink: () -> Unit,
) {
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.chats_title)) }) }) { bars ->
        LazyColumn(contentPadding = bars) {
            items(state.rows.orEmpty(), key = { it.key }) { row ->
                ListItem(
                    headlineContent = { Text(row.title) },
                    modifier = Modifier.animateItem().clickable { onOpen(row.key) },
                )
            }
        }
        if (state.failed) {
            EmptyState(Symbols.error, stringResource(R.string.chats_stopped))
        } else if (state.rows?.isEmpty() == true) {
            EmptyState(
                Symbols.chat,
                stringResource(R.string.chats_empty_title),
                Modifier.padding(bars),
                message = stringResource(R.string.chats_empty_message),
                action = CalloutAction(stringResource(R.string.chats_link), onLink),
            )
        }
    }
}

@ScreenPreviews
@Composable
private fun ChatsScreenTwoChatsPreview() {
    TelephoneTheme { ChatsScreen(ChatsState(rows = twoChats), onOpen = {}, onLink = {}) }
}

@ScreenPreviews
@Composable
private fun ChatsScreenEmptyPreview() {
    TelephoneTheme { ChatsScreen(ChatsState(rows = emptyList()), onOpen = {}, onLink = {}) }
}

@ScreenPreviews
@Composable
private fun ChatsScreenFailedPreview() {
    TelephoneTheme { ChatsScreen(ChatsState(rows = emptyList(), failed = true), onOpen = {}, onLink = {}) }
}

private val twoChats =
    listOf(
        InboxRow(
            key = "a",
            title = "Aisyah",
            kind = ChatKind.DIRECT,
            preview = InboxPreview.Empty,
            lastActivityAt = Instant.EPOCH,
        ),
        InboxRow(
            key = "b",
            title = "Family",
            kind = ChatKind.GROUP,
            preview = InboxPreview.Empty,
            lastActivityAt = Instant.EPOCH,
        ),
    )
