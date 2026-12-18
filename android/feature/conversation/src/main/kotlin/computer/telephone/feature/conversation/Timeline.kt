package computer.telephone.feature.conversation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.ObserveTimelineRequest
import computer.telephone.core.client.TimelineRow
import computer.telephone.core.client.foldRows
import computer.telephone.design.system.CellInputs
import computer.telephone.design.system.ReplyActions
import computer.telephone.design.system.TimelineCell
import computer.telephone.design.system.Tokens
import computer.telephone.design.system.formatDay
import computer.telephone.design.system.glideToStart
import computer.telephone.design.system.rememberTimeFormat
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import java.time.Instant
import java.time.ZoneId

// Nothing is emitted before the core's first snapshot, so the first frame is complete (RFC 6.4). Decoding and applying
// run off the main thread, on decoding, so a snapshot of thousands of rows costs no frame.
fun CoreAPI.observeTimelineRows(
    request: ObserveTimelineRequest,
    decoding: CoroutineDispatcher = Dispatchers.Default,
): Flow<List<TimelineRow>> =
    observeTimeline(request)
        .foldRows()
        .flowOn(decoding)

// Timeline draws a chat's rows, newest at the bottom (RFC 6.4), each as designsystem's TimelineCell: its Bubble in the
// place in its sender's run that the core gives it, under its day's chip where the core says the row opens a day, the
// day said from now in the device's zone, as the time is. The list is laid out from the bottom up, so the newest row is
// its first item, and the list keeps the row at the bottom of the view where it is while rows arrive, leave or change
// above or below it. A chat too short to fill the view starts at the top, under the bar, as WhatsApp's does, so a send
// takes the room below its newest row and nothing visible moves; once the rows fill the view the list stands at the
// newest. A row that moves in view moves through the list's own item animation. One effect alone writes the scroll
// position, for the list's whole life: when a new newest row arrives while the person is at the newest, or is their
// own send, the list glides to it, so the new row slides up from the composer and nothing moves in a single frame. A
// row that arrives during the glide is the glide's to follow. Each bubble and chip sets the room above itself, so the
// list adds none. reply is what a row's suggestion group does, and sheetKey the row the reply sheet is open on, whose
// cell gives the group way to its bubble through the same item animation.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Timeline(
    rows: List<TimelineRow>,
    modifier: Modifier = Modifier,
    reply: ReplyCommands = ReplyCommands(),
    sheetKey: String? = null,
) {
    val state = rememberLazyListState()
    // Whether the newest row is in view and at rest, as the list was last laid out.
    val atNewest by remember(state) { derivedStateOf { !state.canScrollBackward } }
    val newest = rows.lastOrNull()
    val arrival by rememberUpdatedState(Arrival(newest?.key, atNewest || newest.isOwnSend(), rows.size))
    val locale = LocalConfiguration.current.locales[0]
    val zone = ZoneId.systemDefault()
    val time = rememberTimeFormat(locale, zone)
    LaunchedEffect(state) {
        snapshotFlow { arrival }
            .distinctUntilChangedBy { it.key }
            .filter { it.follow }
            .collect { followed ->
                // The list first lays the new row out below the view, keeping what is in view where it was; then it
                // glides.
                snapshotFlow { state.layoutInfo.totalItemsCount }.first { it == followed.count }
                state.glideToStart()
            }
    }
    LazyColumn(
        modifier = modifier.imeNestedScroll(),
        state = state,
        reverseLayout = true,
        verticalArrangement = Arrangement.Top,
        contentPadding = PaddingValues(horizontal = Tokens.Layout.screenMarginList, vertical = Tokens.Space.x2),
    ) {
        items(
            rows.asReversed(),
            key = { row -> row.key },
            contentType = { row -> row.fromMe },
        ) { row ->
            val sheetOpen = row.key == sheetKey
            val inputs =
                remember(row.key, reply, sheetOpen) {
                    CellInputs(
                        reply =
                            ReplyActions(
                                onInsert = reply.onInsert,
                                onSend = { words -> reply.onSendOption(words, row.key) },
                                onMore = { reply.onOpen(row.key) },
                            ),
                        sheetOpen = sheetOpen,
                    )
                }
            TimelineCell(
                row,
                time.format(row.sentAt),
                // Only a row that opens a day draws its day, so the others format none.
                if (row.opensDay) formatDay(row.sentAt, Instant.now(), zone, locale) else "",
                Modifier.animateItem(),
                inputs,
            )
        }
    }
}

// Arrival is the newest row as the list last took it: its key, whether the list follows it, and how many rows the list
// lays out with it.
private data class Arrival(
    val key: String?,
    val follow: Boolean,
    val count: Int,
)

// isOwnSend: the row is a send from this device, written from the tap and not yet handed to the network.
private fun TimelineRow?.isOwnSend() = this != null && fromMe && status == MessageStatus.PENDING
