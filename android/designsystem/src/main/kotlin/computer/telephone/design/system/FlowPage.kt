package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

// FlowWords is what a flow page says: its title, the subtitle under it, and the note, if any, at the content's foot.
class FlowWords(
    val title: String,
    val subtitle: String,
    val note: String? = null,
)

// FlowActions is what a person can do on a flow page: the primary and the secondary at its foot, and Skip in its top
// bar. Each is there only when the caller gives it.
class FlowActions(
    val primary: FlowAction? = null,
    val secondary: FlowAction? = null,
    val onSkip: (() -> Unit)? = null,
)

// FlowAction is one of a flow page's bottom actions: its words, what a tap does, and, for the primary, whether it
// waits on what the tap started.
class FlowAction(
    val title: String,
    val waiting: Boolean = false,
    val onClick: () -> Unit,
)

// FlowPage is the frame of every setup screen, first run's and linking's alike: its words, the page's own content in
// the illustration slot, and its actions. The content scrolls at the largest text while the actions stay on
// screen. The primary waits in place: a progress indicator takes its words' place, the button keeps its size, and a
// tap while it waits does nothing, so nothing moves under a finger (C146).
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FlowPage(
    words: FlowWords,
    actions: FlowActions,
    modifier: Modifier = Modifier,
    illustration: (@Composable () -> Unit)? = null,
) {
    val colors = TelephoneTheme.colors
    Scaffold(
        modifier = modifier,
        containerColor = colors.surfaceScreenBase,
        topBar = {
            TopAppBar(
                title = {},
                actions = {
                    actions.onSkip?.let { TextButton(onClick = it) { Text(stringResource(R.string.ds_skip)) } }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = colors.surfaceScreenBase),
            )
        },
        bottomBar = { ActionColumn(actions.primary, actions.secondary) },
    ) { bars ->
        BoxWithConstraints(Modifier.padding(bars).fillMaxSize()) {
            val room = maxHeight
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Column(
                    Modifier
                        .heightIn(min = room)
                        .fillMaxWidth()
                        .padding(horizontal = Tokens.Layout.screenMarginTitle, vertical = Tokens.Layout.actionArea),
                    verticalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(Tokens.Layout.section)) {
                        Column(verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item)) {
                            Text(
                                words.title,
                                style = Tokens.Typography.screenTitle,
                                color = colors.textPrimary,
                                modifier = Modifier.semantics { heading() },
                            )
                            Text(words.subtitle, style = Tokens.Typography.body, color = colors.textSecondary)
                        }
                        illustration?.let {
                            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { it() }
                        }
                    }
                    words.note?.let {
                        Text(
                            it,
                            style = Tokens.Typography.supporting,
                            color = colors.textSecondary,
                            modifier = Modifier.padding(top = Tokens.Layout.section),
                        )
                    }
                }
            }
        }
    }
}

// The bottom actions: the primary, which may wait in place, and the secondary under it.
@Composable
private fun ActionColumn(
    primary: FlowAction?,
    secondary: FlowAction?,
) {
    val waiting = stringResource(R.string.ds_waiting)
    Column(
        Modifier.padding(Tokens.Layout.actionArea),
        verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
    ) {
        if (primary != null) WaitingPrimary(primary, waiting)
        secondary?.let { ActionButton(it.title, onClick = it.onClick, prominence = Prominence.Secondary) }
    }
}

// The primary, whose progress indicator, Material 3 Expressive's loading shape, takes its words' place while it waits.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun WaitingPrimary(
    primary: FlowAction,
    waiting: String,
) {
    ActionButtonSurface(
        onClick = { if (!primary.waiting) primary.onClick() },
        modifier = Modifier.semantics { if (primary.waiting) stateDescription = waiting },
        prominence = Prominence.Primary,
        enabled = true,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                primary.title,
                style = Tokens.Typography.button,
                textAlign = TextAlign.Center,
                modifier = Modifier.alpha(if (primary.waiting) 0f else 1f),
            )
            if (primary.waiting) {
                LoadingIndicator(
                    modifier = Modifier.size(Tokens.Size.iconStandalone),
                    color = LocalContentColor.current,
                )
            }
        }
    }
}

// The room a screen under its top bar gives a page on a Pixel 8, which the page fills; a board has no screen to fill.
private val SCREEN_ROOM = 640.dp

@BoardPreviews
@Composable
private fun FlowPagePreview() {
    val page = Modifier.height(SCREEN_ROOM)
    Board(Page.Screen) {
        Sample("A page with a secondary") {
            FlowPage(
                FlowWords(
                    "First Space",
                    "A Space shares memories from the chats you choose with the people you invite.",
                ),
                FlowActions(FlowAction("Create a Space") {}, secondary = FlowAction("Not now") {}),
                page,
            )
        }
        Sample("A page with no secondary") {
            FlowPage(
                FlowWords("You're All Set", "Your chats are in one place."),
                FlowActions(FlowAction("Open my chats") {}),
                page,
            )
        }
        Sample("The illustration, Skip and the note") {
            FlowPage(
                FlowWords(
                    "Private by Design",
                    "Your chat history stays on your phone. Chats you memorise are processed by us and OpenAI, " +
                        "which normally keeps them up to 30 days.",
                    note = "Your linked accounts stay on this phone.",
                ),
                FlowActions(FlowAction("Continue") {}, onSkip = {}),
                page,
            ) {
                Icon(
                    Symbols.lock,
                    contentDescription = null,
                    modifier = Modifier.size(Tokens.Size.avatarHeader),
                    tint = TelephoneTheme.colors.textSecondary,
                )
            }
        }
        Sample("The primary waiting") {
            FlowPage(
                FlowWords(
                    "Get a Nudge",
                    "Get a notification for every message, as each app sends it. Muted chats stay quiet.",
                ),
                FlowActions(FlowAction("Continue", waiting = true) {}),
                page,
            )
        }
    }
}
