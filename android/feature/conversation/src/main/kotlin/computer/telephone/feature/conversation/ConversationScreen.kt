package computer.telephone.feature.conversation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import computer.telephone.core.client.ChatCapabilities
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.RunPosition
import computer.telephone.design.system.Avatar
import computer.telephone.design.system.AvatarSize
import computer.telephone.design.system.Callout
import computer.telephone.design.system.CalloutTone
import computer.telephone.design.system.Composer
import computer.telephone.design.system.ContentSwitch
import computer.telephone.design.system.ConversationColumn
import computer.telephone.design.system.EmptyState
import computer.telephone.design.system.FootLine
import computer.telephone.design.system.Notice
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.Symbols
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens
import computer.telephone.design.system.composerBottomInset

// ConversationScreen is the chat its model observes, over the composer the model holds, its sends handed to the model.
// onAttach opens the attachment picker: Attach is drawn only while the chat takes files and there is a picker.
@Composable
fun ConversationScreen(
    model: ConversationViewModel,
    modifier: Modifier = Modifier,
    onAttach: (() -> Unit)? = null,
) {
    val state by model.state.collectAsState()
    val commands =
        ReplyCommands(
            onInsert = model::insert,
            onSendOption = model::sendOption,
            onOpen = model::openReply,
            onShrink = { model.showReply(Reply.Shown.STRIP) },
            onGrow = { model.showReply(Reply.Shown.SHEET) },
            onEnd = model::endReply,
        )
    ConversationScreen(
        state,
        model.composer,
        ConversationActions(onSend = model::send, onAttach = onAttach, reply = commands),
        modifier = modifier,
    ) { Reply(state, model.ask, commands) }
    UnsentAlert(state.unsent, onDismiss = model::clearUnsent)
}

// ConversationActions is what the composer's buttons do: Send hands its words on, and Attach, drawn only with an
// action, opens the picker. reply is what the suggestion groups, the reply sheet and the strip do.
class ConversationActions(
    val onSend: () -> Unit = {},
    val onAttach: (() -> Unit)? = null,
    val reply: ReplyCommands = ReplyCommands(),
)

// ReplyCommands is what the person does with a message's suggestions, each handed to the model: fill the composer with
// an option (onInsert), send an option of the message whose row has a key (onSendOption), open the reply sheet on that
// message (onOpen), shrink the sheet into the strip (onShrink), grow it back (onGrow), and end the reply (onEnd).
class ReplyCommands(
    val onInsert: (String) -> Unit = {},
    val onSendOption: (String, String) -> Unit = { _, _ -> },
    val onOpen: (String) -> Unit = {},
    val onShrink: () -> Unit = {},
    val onGrow: () -> Unit = {},
    val onEnd: () -> Unit = {},
)

// The bottom inset rides on the keyboard (imePadding), so the timeline shrinks in the same frame as the keyboard rises,
// and the timeline's own drag hides the keyboard (imeNestedScroll). reply is what answers a message over the composer,
// offered only the room between the bar and the composer, so the composer stays in view whatever it answers: by
// default the reply sheet the state's reply shows, with an Ask field of its own, or the strip it shrinks to, and
// nothing while the person replies to no message. Until the first snapshot arrives,
// rows is null and the timeline draws nothing, so its first frame is complete (RFC 6.4). The composer keeps its words
// until the model takes them. Once either stream fails, what they gave stays, and the failure never shares pixels with
// a row: with rows, it is a callout of its own above the foot, where the newest rows end, which the timeline keeps
// clear of as it does the composer; with none, it stands alone in the timeline's room. Where the source takes no
// message, its read-only line is the bottom bar in the composer's place, and the timeline takes the room above it.
@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun ConversationScreen(
    state: ConversationState,
    composer: TextFieldState,
    actions: ConversationActions,
    modifier: Modifier = Modifier,
    reply: @Composable () -> Unit = { Reply(state, rememberTextFieldState(), actions.reply) },
) {
    val foot = state.foot
    val chat = state.chat
    val rows = state.rows
    val colors = TelephoneTheme.colors
    Scaffold(
        modifier = modifier.semantics { testTagsAsResourceId = true },
        containerColor = colors.surfaceConversationCanvas,
        topBar = {
            TopAppBar(
                title = { if (chat != null) BarTitle(chat) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = colors.surfaceBarConversation),
            )
        },
        bottomBar = { if (foot == Foot.ReadOnly) FootLine(stringResource(R.string.conversation_read_only)) },
    ) { bars ->
        ConversationColumn(
            timeline = {
                if (rows != null) {
                    Timeline(rows, Modifier.fillMaxSize().testTag(TIMELINE), actions.reply, state.sheetKey)
                }
                if (state.failed && rows.isNullOrEmpty()) {
                    EmptyState(Symbols.warning, stringResource(R.string.conversation_stopped))
                }
            },
            reply = reply,
            composer = {
                Column {
                    ContentSwitch(state.failed && !rows.isNullOrEmpty(), Modifier.fillMaxWidth()) { failedWithRows ->
                        if (failedWithRows) FailureCallout()
                    }
                    if (foot is Foot.Composer) {
                        Composer(
                            state = composer,
                            onAttach = actions.onAttach.takeIf { foot.attach },
                            onSend = actions.onSend,
                            modifier = Modifier.padding(bottom = composerBottomInset).testTag(COMPOSER),
                        )
                    }
                }
            },
            modifier =
                Modifier
                    .fillMaxSize()
                    .padding(bars)
                    .consumeWindowInsets(bars)
                    .imePadding(),
        )
    }
}

// The failure above the foot, on the canvas, below the newest row.
@Composable
private fun FailureCallout() {
    Callout(
        Notice(Symbols.warning, stringResource(R.string.conversation_stopped), tone = CalloutTone.Warning),
        Modifier.padding(
            start = Tokens.Layout.screenMarginList,
            end = Tokens.Layout.screenMarginList,
            bottom = Tokens.Space.x2,
        ),
    )
}

// BarTitle is the chat's letter avatar and its name. The bar's trailing side is the history ring's: both features draw
// there.
@Composable
private fun BarTitle(chat: ChatRow) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.rowLeadingGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(chat.initials, AvatarSize.Bar)
        Text(chat.title)
    }
}

// The tags the jank harness and device journeys find the screen's parts by.
const val TIMELINE = "timeline"
const val COMPOSER = "composer"

// A group chat: others' rows under their senders' names, and the person's own in each state a send passes through.
@ScreenPreviews
@Composable
private fun ConversationScreenPreview() {
    TelephoneTheme {
        ConversationScreen(ConversationState(sampleChat, sampleRows), rememberTextFieldState(), ConversationActions())
    }
}

// A chat whose streams failed before any row arrived: the failure alone.
@ScreenPreviews
@Composable
private fun ConversationScreenFailedPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(sampleChat, emptyList(), failed = true),
            rememberTextFieldState(),
            ConversationActions(),
        )
    }
}

// A group chat taller than its room whose streams failed after its first page: the rows it gave, and the failure above
// the composer, below the newest of them.
@ScreenPreviews
@Composable
private fun ConversationScreenFailedWithRowsPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(familyChat, familyRows, failed = true),
            rememberTextFieldState(),
            ConversationActions(),
        )
    }
}

// A group chat taller than its room, which opens at its newest message.
@ScreenPreviews
@Composable
private fun ConversationScreenLongChatPreview() {
    TelephoneTheme {
        ConversationScreen(ConversationState(familyChat, familyRows), rememberTextFieldState(), ConversationActions())
    }
}

// A chat the source takes no message in: its read-only line where the composer would be.
@ScreenPreviews
@Composable
private fun ConversationScreenReadOnlyPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(sampleChat.copy(capabilities = ChatCapabilities()), sampleRows),
            rememberTextFieldState(),
            ConversationActions(),
        )
    }
}

// Before the first snapshot: the bars alone, and no timeline.
@ScreenPreviews
@Composable
private fun ConversationScreenWaitingPreview() {
    TelephoneTheme {
        ConversationScreen(ConversationState(sampleChat), rememberTextFieldState(), ConversationActions())
    }
}

// The book club's messages: others' under their senders' names, and the person's own in each state a send passes
// through.
private val sampleRows =
    listOf(
        makeSampleMessage("a", "Ana", "Has everyone finished the last chapter?", "2026-11-08T08:58:00Z")
            .copy(opensDay = true),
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
