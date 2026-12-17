package computer.telephone.feature.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import computer.telephone.design.system.Callout
import computer.telephone.design.system.CalloutAction
import computer.telephone.design.system.CalloutHost
import computer.telephone.design.system.CalloutTone
import computer.telephone.design.system.ChatListRow
import computer.telephone.design.system.EmptyState
import computer.telephone.design.system.Notice
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.Symbols
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens
import computer.telephone.design.system.formatLastActivity
import computer.telephone.design.system.makeOlderSampleChats
import computer.telephone.design.system.makeScreenOfSampleChats
import computer.telephone.design.system.rememberNow
import computer.telephone.design.system.rememberTimeFormat
import computer.telephone.design.system.sampleNow
import java.time.ZoneOffset
import java.time.ZonedDateTime

// ChatsScreen is the list of chats from the core, every network merged, as WhatsApp's is (CH-1, CH-14). A tap hands the
// chat's key to onOpen, which pushes its conversation on the stack that owns the path. With no chat at all, it offers
// to link a chat app, which onLink does: the stack's way to the link screens. Each row's time is said from now, which
// changes with the day.
@Composable
fun ChatsScreen(
    model: ChatsViewModel,
    onOpen: (chatKey: String) -> Unit,
    onLink: () -> Unit,
) {
    val state by model.state.collectAsState()
    ChatsScreen(state, rememberNow(), onOpen, onLink)
}

// The large bar "Chats" collapses as the list scrolls. The rows sit in one container a step lighter than the page, with
// rounded top corners (CH-14), each with its last activity said from now, in now's zone and the device's locale. Until
// the first snapshot it draws no row. Once the stream fails, the failure is a callout at the head of the list, above
// the rows it gave, since a failure never shares pixels with a row; with no row it stands alone in the container.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatsScreen(
    state: ChatsState,
    now: ZonedDateTime,
    onOpen: (chatKey: String) -> Unit,
    onLink: () -> Unit,
) {
    val bar = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(bar.nestedScrollConnection),
        topBar = { LargeTopAppBar(title = { Text(stringResource(R.string.chats_title)) }, scrollBehavior = bar) },
    ) { bars ->
        val locale = LocalConfiguration.current.locales[0]
        val time = rememberTimeFormat(locale, now.zone)
        val rows = state.rows.orEmpty()
        val list = rememberLazyListState()
        // The list's one writer of its scroll position: when the rows change, the list keeps its first visible index
        // and offset, as WhatsApp's does, rather than the first visible row's key, which a keyed list keeps by itself.
        // So a chat that moves to the top while the person is scrolled down shifts the rows in view down one, and one
        // that moves to the top while the list is at its top shows there, as does a failure that heads the list. It
        // asks once a change of rows is composed and before it is laid out, so it reads where the list stood. A fling
        // is left alone, since asking for a position stops it.
        val failedWithRows = state.failed && rows.isNotEmpty()
        DisposableEffect(rows, failedWithRows) {
            if (!list.isScrollInProgress) {
                list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
            }
            onDispose {}
        }
        LazyColumn(
            state = list,
            contentPadding = PaddingValues(bottom = bars.calculateBottomPadding()),
            modifier =
                Modifier
                    .padding(top = bars.calculateTopPadding())
                    .fillMaxSize()
                    .clip(RoundedCornerShape(topStart = Tokens.Radius.sheet, topEnd = Tokens.Radius.sheet))
                    .background(MaterialTheme.colorScheme.surfaceContainerLowest),
        ) {
            if (failedWithRows) {
                item(key = FAILURE_KEY) { FailureCallout() }
            }
            items(rows, key = { it.key }) { row ->
                ChatListRow(
                    row,
                    row.lastActivityAt?.let { formatLastActivity(it, now.toInstant(), time, locale) },
                    Modifier
                        .animateItem()
                        .clickable { onOpen(row.key) }
                        .padding(horizontal = Tokens.Layout.screenMarginList),
                )
            }
        }
        if (state.failed && rows.isEmpty()) {
            EmptyState(Symbols.warning, stringResource(R.string.chats_stopped), Modifier.padding(bars))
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

// The failure at the head of the list, set into the list's raised container above the rows.
@Composable
private fun FailureCallout() {
    Callout(
        Notice(Symbols.warning, stringResource(R.string.chats_stopped), tone = CalloutTone.Warning),
        Modifier.padding(horizontal = Tokens.Layout.screenMarginList, vertical = Tokens.Space.x2),
        host = CalloutHost.Raised,
    )
}

@ScreenPreviews
@Composable
private fun ChatsScreenOneScreenPreview() {
    TelephoneTheme { PreviewChats(ChatsState(rows = makeScreenOfSampleChats(sampleNow))) }
}

@ScreenPreviews
@Composable
private fun ChatsScreenManyRowsPreview() {
    TelephoneTheme {
        PreviewChats(
            ChatsState(rows = makeScreenOfSampleChats(sampleNow) + makeOlderSampleChats(sampleNow)),
        )
    }
}

@ScreenPreviews
@Composable
private fun ChatsScreenEmptyPreview() {
    TelephoneTheme { PreviewChats(ChatsState(rows = emptyList())) }
}

@ScreenPreviews
@Composable
private fun ChatsScreenFailedWithRowsPreview() {
    TelephoneTheme { PreviewChats(ChatsState(rows = makeScreenOfSampleChats(sampleNow), failed = true)) }
}

@ScreenPreviews
@Composable
private fun ChatsScreenFailedPreview() {
    TelephoneTheme { PreviewChats(ChatsState(rows = emptyList(), failed = true)) }
}

// Chats as its previews draw it: times said from sampleNow, in UTC, so the images do not change with the day or the
// host's zone; Robolectric's locale is English.
@Composable
private fun PreviewChats(state: ChatsState) {
    ChatsScreen(state, sampleNow.atZone(ZoneOffset.UTC), onOpen = {}, onLink = {})
}

// The failure's key in the list: rows are keyed by their chat's key, a string, so a number never matches one.
private const val FAILURE_KEY = 0
