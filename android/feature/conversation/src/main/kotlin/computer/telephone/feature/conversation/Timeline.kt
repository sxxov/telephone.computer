package computer.telephone.feature.conversation

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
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
import androidx.compose.ui.platform.LocalContext
import computer.telephone.coreclient.CoreAPI
import computer.telephone.coreclient.MessageStatus
import computer.telephone.coreclient.ObserveTimelineRequest
import computer.telephone.coreclient.TimelineRow
import computer.telephone.coreclient.applyTo
import computer.telephone.designsystem.Bubble
import computer.telephone.designsystem.BubbleRun
import computer.telephone.designsystem.Tokens
import computer.telephone.designsystem.glideToStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.runningFold
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// timelineRows is a chat's rows as the core streams them, oldest first: the complete first snapshot, then each update
// applied to the rows before it. Nothing is emitted before the snapshot, so the first frame is complete (RFC 6.4).
// Decoding and applying run off the main thread, so a snapshot of thousands of rows costs no frame.
fun CoreAPI.timelineRows(request: ObserveTimelineRequest): Flow<List<TimelineRow>> =
    observeTimeline(request)
        .runningFold(null as List<TimelineRow>?) { rows, update -> update.applyTo(rows.orEmpty()) }
        .filterNotNull()
        .flowOn(Dispatchers.Default)

// Timeline draws a chat's rows, newest at the bottom (RFC 6.4), each as designsystem's Bubble in its place in its
// sender's run. The list is laid out from the bottom up, so the newest row is its first item, and the list keeps the
// row at the bottom of the view where it is while rows arrive, leave or change above or below it. A chat too short to
// fill the view starts at the top, under the bar, as WhatsApp's does, so a send takes the room below its newest row
// and nothing visible moves; once the rows fill the view the list stands at the newest. A row that moves in
// view moves through the list's own item animation. One effect alone writes the scroll position, for the list's whole
// life: when a new newest row arrives while the person is at the newest, or is their own send, the list glides to it,
// so the new row slides up from the composer and nothing moves in a single frame. A row that arrives during the glide
// is the glide's to follow. Each bubble sets the room above itself, so the list adds none.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Timeline(
    rows: List<TimelineRow>,
    modifier: Modifier = Modifier,
) {
    val state = rememberLazyListState()
    // Whether the newest row is in view and at rest, as the list was last laid out.
    val atNewest by remember(state) { derivedStateOf { !state.canScrollBackward } }
    val newest = rows.lastOrNull()
    val arrival by rememberUpdatedState(Arrival(newest?.key, atNewest || newest.isOwnSend(), rows.size))
    val time = rememberTimeFormat()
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
        itemsIndexed(
            rows.asReversed(),
            key = { _, row -> row.key },
            contentType = { _, row -> row.fromMe },
        ) { fromNewest, row ->
            Bubble(
                row,
                time.format(row.sentAt),
                Modifier.animateItem(),
                run = rows.runAt(rows.lastIndex - fromNewest, time.zone),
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

// runAt is the place of the row at index in its run: it joins the row above it and the row below it when one person
// sent both on the same day in zone, as WhatsApp runs them.
private fun List<TimelineRow>.runAt(
    index: Int,
    zone: ZoneId,
): BubbleRun {
    val row = get(index)
    return BubbleRun.of(
        joinsAbove = row.joins(getOrNull(index.dec()), zone),
        joinsBelow = row.joins(getOrNull(index.inc()), zone),
    )
}

private fun TimelineRow.joins(
    other: TimelineRow?,
    zone: ZoneId,
) = other != null &&
    other.fromMe == fromMe &&
    other.senderName == senderName &&
    other.sentAt.atZone(zone).toLocalDate() == sentAt.atZone(zone).toLocalDate()

// rememberTimeFormat is how a row's time reads: the hour and minute in the device's zone, in the locale's order, on the
// 12- or 24-hour clock the device is set to, as the source app shows it.
@Composable
internal fun rememberTimeFormat(): DateTimeFormatter {
    val locale = LocalConfiguration.current.locales[0]
    val hours24 = DateFormat.is24HourFormat(LocalContext.current)
    return remember(locale, hours24) {
        val pattern = DateFormat.getBestDateTimePattern(locale, if (hours24) HOURS_24 else HOURS_12)
        DateTimeFormatter.ofPattern(pattern, locale).withZone(ZoneId.systemDefault())
    }
}

private const val HOURS_24 = "Hm"
private const val HOURS_12 = "hm"
