package computer.telephone.feature.conversation

import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import computer.telephone.core.client.ChatCapabilities
import computer.telephone.core.client.ChatHistory
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.HistorySync
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.RunPosition
import computer.telephone.core.client.TimelineRow
import computer.telephone.design.system.Composer
import computer.telephone.design.system.ContentSwitch
import computer.telephone.design.system.ConversationColumn
import computer.telephone.design.system.EmptyState
import computer.telephone.design.system.ReplyActions
import computer.telephone.design.system.ReplyChoices
import computer.telephone.design.system.ReplySheet
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.Symbols
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens
import computer.telephone.design.system.makeSampleRow
import java.time.Instant
import java.time.format.DateTimeFormatter

// ConversationScreen is the chat its model observes, over the composer the model holds, its sends handed to the model.
@Composable
fun ConversationScreen(
    model: ConversationViewModel,
    modifier: Modifier = Modifier,
) {
    val state by model.state.collectAsState()
    ConversationScreen(state, model.composer, sheetOpen = false, onSend = model::send, modifier = modifier)
    UnsentAlert(state.unsent, onDismiss = model::clearUnsent)
}

// The bottom inset rides on the keyboard (imePadding), so the timeline shrinks in the same frame as the keyboard rises,
// and the timeline's own drag hides the keyboard (imeNestedScroll). The reply sheet is offered only the room between
// the bar and the composer, so the composer stays in view whatever the sheet answers. Until the first snapshot arrives,
// rows is null and the timeline draws nothing, so its first frame is complete (RFC 6.4). The composer keeps its words
// until the model takes them, and once either stream fails, what they gave stays under the failure.
@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun ConversationScreen(
    state: ConversationState,
    composer: TextFieldState,
    sheetOpen: Boolean,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val chat = state.chat
    val rows = state.rows
    val colors = TelephoneTheme.colors
    val time = rememberTimeFormat()
    val target = remember(sheetOpen) { if (sheetOpen) rows?.lastOrNull { !it.fromMe } else null }
    Scaffold(
        modifier = modifier.semantics { testTagsAsResourceId = true },
        containerColor = colors.surfaceConversationCanvas,
        topBar = {
            TopAppBar(
                title = { if (chat != null) Text(chat.title) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = colors.surfaceBarConversation),
            )
        },
    ) { bars ->
        ConversationColumn(
            timeline = { if (rows != null) Timeline(rows, Modifier.fillMaxSize().testTag(TIMELINE)) },
            reply = {
                ContentSwitch(target) { message -> if (message != null) Sheet(message, time, composer) }
            },
            composer = {
                Composer(
                    state = composer,
                    onAttach = {},
                    onSend = onSend,
                    modifier = Modifier.padding(bottom = Tokens.Space.x1).testTag(COMPOSER),
                )
            },
            modifier =
                Modifier
                    .fillMaxSize()
                    .padding(bars)
                    .consumeWindowInsets(bars)
                    .imePadding(),
        )
        if (state.failed) EmptyState(Symbols.error, stringResource(R.string.conversation_stopped))
    }
}

// Sheet is the reply sheet over the composer (SU-3), replying to message, with the options its row carries
// (TimelineRow.suggestions): until they are ready they are still arriving, so it draws them at their final size as
// skeletons; an option, once there, fills the composer, and sending stays a tap on Send.
@Composable
private fun Sheet(
    message: TimelineRow,
    time: DateTimeFormatter,
    composer: TextFieldState,
) {
    val options = (message.suggestions as? TimelineRow.Suggestions.Ready)?.options
    ReplySheet(
        message = message,
        time = time.format(message.sentAt),
        choices = ReplyChoices(options, rememberTextFieldState()),
        actions = ReplyActions(onInsert = { composer.setTextAndPlaceCursorAtEnd(it) }),
        modifier = Modifier.fillMaxWidth(),
    )
}

// The tags the jank harness and device journeys find the screen's parts by.
const val TIMELINE = "timeline"
const val COMPOSER = "composer"

// A group chat: others' rows under their senders' names, and the person's own in each state a send passes through.
@ScreenPreviews
@Composable
private fun ConversationScreenPreview() {
    TelephoneTheme {
        ConversationScreen(ConversationState(sampleChat, sampleRows), rememberTextFieldState(), false, {})
    }
}

// The reply sheet open over the composer, replying to the newest message from someone else, its options arriving.
@ScreenPreviews
@Composable
private fun ConversationScreenSheetPreview() {
    TelephoneTheme {
        ConversationScreen(ConversationState(sampleChat, sampleRows), rememberTextFieldState(), true, {})
    }
}

// The reply sheet over a long message at the largest text: the message cut at its lines, the options scrolling in the
// room the bar and the composer leave, the composer in view.
@ScreenPreviews
@Composable
private fun ConversationScreenLongSheetPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(
                sampleChat,
                sampleRows + makeSampleMessage("g", "Ana", LONG_MESSAGE, "2026-11-08T09:43:00Z"),
            ),
            rememberTextFieldState(),
            sheetOpen = true,
            onSend = {},
        )
    }
}

private const val LONG_MESSAGE =
    "So here is the plan for Saturday, as far as I have it. We meet at the station at nine, take the train to the " +
        "lake, and walk round to the café on the far side, which opens at ten. Ana brings the blanket, Ben the " +
        "games, and I'll have the tickets on my phone. If it rains we go to the museum instead and have lunch " +
        "there. Let me know by Thursday evening whether that works for everyone."

// A chat whose streams failed after its first page: what they gave, under the failure.
@ScreenPreviews
@Composable
private fun ConversationScreenFailedPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(sampleChat, sampleRows, failed = true),
            rememberTextFieldState(),
            sheetOpen = false,
            onSend = {},
        )
    }
}

// Before the first snapshot: the bars alone, and no timeline.
@ScreenPreviews
@Composable
private fun ConversationScreenWaitingPreview() {
    TelephoneTheme {
        ConversationScreen(ConversationState(sampleChat), rememberTextFieldState(), false, {})
    }
}

private val sampleChat =
    ChatRow(
        title = "Book club",
        initials = "BC",
        kind = ChatKind.GROUP,
        capabilities = ChatCapabilities(),
        history = ChatHistory(sync = HistorySync.DEFAULT),
    )

private val sampleRows =
    listOf(
        makeSampleMessage("a", "Ana", "Has everyone finished the last chapter?", "2026-11-08T08:58:00Z"),
        makeSampleMessage("b", "", "Almost, two pages left", "2026-11-08T09:02:00Z", MessageStatus.READ),
        makeSampleMessage("c", "Ben", "Same. No spoilers please", "2026-11-08T09:05:00Z"),
        makeSampleMessage(
            "d",
            "",
            "Thursday at seven still works for me",
            "2026-11-08T09:41:00Z",
            MessageStatus.DELIVERED,
        ).copy(run = RunPosition.FIRST),
        makeSampleMessage("e", "", "The café on the corner?", "2026-11-08T09:41:30Z", MessageStatus.FAILED_RETRYABLE)
            .copy(run = RunPosition.MIDDLE),
        makeSampleMessage("f", "", "I'll bring snacks", "2026-11-08T09:42:00Z", MessageStatus.PENDING)
            .copy(run = RunPosition.LAST),
    )

private fun makeSampleMessage(
    key: String,
    sender: String,
    text: String,
    sentAt: String,
    status: MessageStatus = MessageStatus.READ,
) = makeSampleRow(text, fromMe = sender.isEmpty(), status = status, senderName = sender)
    .copy(key = key, sentAt = Instant.parse(sentAt))
