package computer.telephone.feature.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.tooling.preview.PreviewLightDark
import computer.telephone.coreclient.MemoryMark
import computer.telephone.coreclient.MessageStatus
import computer.telephone.coreclient.TimelineRow
import computer.telephone.designsystem.ContentSwitch
import computer.telephone.designsystem.TelephoneTheme
import computer.telephone.designsystem.Tokens
import java.time.Instant

// ConversationScreen is one chat: its timeline over the bottom inset, which is the reply sheet and the composer as one
// (RFC 6.4). The inset rides on the keyboard (imePadding), so the timeline shrinks in the same frame as the keyboard
// rises, and the timeline's own drag hides the keyboard (imeNestedScroll). Until the first snapshot arrives, rows is
// null and the timeline draws nothing, so its first frame is complete. The reply sheet shows while sheetOpen, which its
// owner sets: suggestions once they reach the screen (SU-3), the jank harness until then. Its view model, attaching
// and sending come with the slice; the jank harness drives this screen through the tags the harness finds it by.
@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun ConversationScreen(
    title: String,
    rows: List<TimelineRow>?,
    sheetOpen: Boolean,
    onSend: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val composer = rememberTextFieldState()
    val colors = TelephoneTheme.colors
    Scaffold(
        modifier = modifier.semantics { testTagsAsResourceId = true },
        containerColor = colors.surfaceConversationCanvas,
        topBar = {
            TopAppBar(
                title = { Text(title) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = colors.surfaceBarConversation),
            )
        },
        bottomBar = {
            Column(Modifier.navigationBarsPadding().imePadding()) {
                ContentSwitch(sheetOpen) { open -> if (open) ReplySheet() }
                Composer(
                    state = composer,
                    onSend = {
                        onSend(composer.text.toString())
                        composer.clearText()
                    },
                )
            }
        },
    ) { bars ->
        if (rows != null) {
            Timeline(
                rows,
                Modifier
                    .fillMaxSize()
                    .padding(bars)
                    .consumeWindowInsets(bars)
                    .testTag(TIMELINE),
            )
        }
    }
}

// Composer is attach, the message field and send (CH-8). Attach holds its place, disabled, until attaching comes with
// the slice. Send stays disabled while the field is empty, and every send is an explicit tap.
@Composable
private fun Composer(
    state: TextFieldState,
    onSend: () -> Unit,
) {
    TextField(
        state = state,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Tokens.Space.x2, vertical = Tokens.Space.x1)
                .testTag(COMPOSER),
        placeholder = { Text(stringResource(R.string.composer_hint)) },
        leadingIcon = {
            TextButton(onClick = {}, enabled = false) {
                Text(stringResource(R.string.composer_attach))
            }
        },
        trailingIcon = {
            TextButton(onClick = onSend, enabled = state.text.isNotBlank()) {
                Text(stringResource(R.string.composer_send))
            }
        },
        shape = RoundedCornerShape(Tokens.Radius.messageField),
    )
}

// ReplySheet is the suggested replies over the composer (SU-3). Until suggestions reach it, it shows fixed options, so
// the jank harness can open and close it over a moving timeline.
@Composable
private fun ReplySheet() {
    val colors = TelephoneTheme.colors
    Column(
        Modifier
            .fillMaxWidth()
            .background(colors.surfaceConversationBubble, RoundedCornerShape(Tokens.Radius.sheet))
            .padding(Tokens.Layout.actionArea),
        verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
    ) {
        Text(
            stringResource(R.string.reply_sheet_title),
            style = Tokens.Typography.sectionHeader,
            color = colors.textSecondary,
        )
        for (option in stringArrayResource(R.array.reply_sheet_options)) {
            Text(
                option,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .background(colors.surfaceConversationReply, RoundedCornerShape(Tokens.Radius.inlineCardInner))
                        .padding(horizontal = Tokens.Space.x3, vertical = Tokens.Layout.rowPaddingV),
                style = Tokens.Typography.body,
                color = colors.textPrimary,
            )
        }
    }
}

// The tags the jank harness and device journeys find the screen's parts by.
const val TIMELINE = "timeline"
const val COMPOSER = "composer"

// A group chat: others' rows under their senders' names, and the person's own in each state a send passes through.
@PreviewLightDark
@Composable
private fun ConversationScreenPreview() {
    TelephoneTheme {
        ConversationScreen(title = SAMPLE_TITLE, rows = sampleRows, sheetOpen = false, onSend = {})
    }
}

// Before the first snapshot: the bars alone, and no timeline.
@PreviewLightDark
@Composable
private fun ConversationScreenWaitingPreview() {
    TelephoneTheme {
        ConversationScreen(title = SAMPLE_TITLE, rows = null, sheetOpen = false, onSend = {})
    }
}

private const val SAMPLE_TITLE = "Book club"

private val sampleRows =
    listOf(
        sample("a", "Ana", "Has everyone finished the last chapter?", "2026-11-08T08:58:00Z"),
        sample("b", "", "Almost, two pages left", "2026-11-08T09:02:00Z", MessageStatus.READ),
        sample("c", "Ben", "Same. No spoilers please", "2026-11-08T09:05:00Z"),
        sample("d", "", "Thursday at seven still works for me", "2026-11-08T09:41:00Z", MessageStatus.DELIVERED),
        sample("e", "", "The café on the corner?", "2026-11-08T09:41:30Z", MessageStatus.FAILED_RETRYABLE),
        sample("f", "", "I'll bring snacks", "2026-11-08T09:42:00Z", MessageStatus.PENDING),
    )

private fun sample(
    key: String,
    sender: String,
    text: String,
    sentAt: String,
    status: MessageStatus = MessageStatus.READ,
) = TimelineRow(
    key = key,
    senderName = sender,
    fromMe = sender.isEmpty(),
    text = text,
    sentAt = Instant.parse(sentAt),
    status = status,
    quote = TimelineRow.Quote.Empty,
    memory = MemoryMark.NONE,
)
