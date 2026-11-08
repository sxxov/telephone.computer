package computer.telephone.feature.conversation

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import computer.telephone.coreclient.CoreAPI
import computer.telephone.coreclient.MessageStatus
import computer.telephone.coreclient.ObserveTimelineRequest
import computer.telephone.coreclient.TimelineRow
import computer.telephone.coreclient.applyTo
import computer.telephone.designsystem.TelephoneTheme
import computer.telephone.designsystem.Tokens
import computer.telephone.designsystem.riseToStart
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.isActive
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

// Timeline draws a chat's rows, newest at the bottom (RFC 6.4). The list is laid out from the bottom up, so the newest
// row is its first item, and the list keeps the row at the bottom of the view where it is while rows arrive, leave or
// change above or below it. A row that moves in view moves through the list's own item animation. One effect alone
// writes the scroll position: when a new newest row arrives while the person is at the newest, or is their own send,
// the list rises to it, so the new row slides up from the composer and nothing moves in a single frame.
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Timeline(
    rows: List<TimelineRow>,
    modifier: Modifier = Modifier,
) {
    val state = rememberLazyListState()
    // Whether the newest row is in view and at rest, as the list was last laid out.
    val atNewest by remember(state) { derivedStateOf { !state.canScrollBackward } }
    // Whether the list is rising to a newest row, so a row that arrives during the rise is followed too.
    var rising by remember { mutableStateOf(false) }
    val newest = rows.lastOrNull()
    val follow = atNewest || rising || newest.isOwnSend()
    val count = rows.size
    val time = rememberTimeFormat()
    LaunchedEffect(newest?.key) {
        if (!follow) return@LaunchedEffect
        rising = true
        try {
            // The list first lays the new row out below the view, keeping what is in view where it was; then it rises.
            snapshotFlow { state.layoutInfo.totalItemsCount }.first { it == count }
            state.riseToStart()
            rising = false
        } catch (stopped: CancellationException) {
            // A newer row took the rise over, and keeps rising; otherwise the person took the list, which stops it.
            if (!isActive) throw stopped
            rising = false
        }
    }
    LazyColumn(
        modifier = modifier.imeNestedScroll(),
        state = state,
        reverseLayout = true,
        contentPadding = PaddingValues(vertical = Tokens.Space.x2),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x1),
    ) {
        items(rows.asReversed(), key = { it.key }, contentType = { it.fromMe }) { row ->
            Bubble(row, time, Modifier.animateItem())
        }
    }
}

// isOwnSend: the row is a send from this device, written from the tap and not yet handed to the network.
private fun TimelineRow?.isOwnSend() = this != null && fromMe && status == MessageStatus.PENDING

// rememberTimeFormat is how a row's time reads: the hour and minute in the device's zone, in the locale's order, on the
// 12- or 24-hour clock the device is set to, as the source app shows it.
@Composable
private fun rememberTimeFormat(): DateTimeFormatter {
    val locale = LocalConfiguration.current.locales[0]
    val hours24 = DateFormat.is24HourFormat(LocalContext.current)
    return remember(locale, hours24) {
        val pattern = DateFormat.getBestDateTimePattern(locale, if (hours24) HOURS_24 else HOURS_12)
        DateTimeFormatter.ofPattern(pattern, locale).withZone(ZoneId.systemDefault())
    }
}

private const val HOURS_24 = "Hm"
private const val HOURS_12 = "hm"

// Bubble is a first cut of design system v1's Bubble (V2-23): one message, the person's own at the end, with its time
// and, on the person's own, its status at the bottom end. Its height comes from its content alone, and a status change
// keeps it, since the person's own bubble always holds its status.
@Composable
private fun Bubble(
    row: TimelineRow,
    time: DateTimeFormatter,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val fill = if (row.fromMe) colors.accentMine else colors.surfaceConversationBubble
    val ink = if (row.fromMe) colors.textOnMine else colors.textPrimary
    val quiet = if (row.fromMe) colors.textOnAccentSecondary else colors.textSecondary
    Box(
        modifier.fillMaxWidth().padding(horizontal = Tokens.Layout.screenMarginList),
        contentAlignment = if (row.fromMe) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Column(
            Modifier
                .padding(
                    start = if (row.fromMe) Tokens.Space.x10 else Tokens.Space.x0,
                    end = if (row.fromMe) Tokens.Space.x0 else Tokens.Space.x10,
                ).background(fill, RoundedCornerShape(Tokens.Radius.bubble))
                .padding(horizontal = Tokens.Space.x3, vertical = Tokens.Space.x2),
        ) {
            if (row.senderName.isNotEmpty()) {
                Text(row.senderName, style = Tokens.Typography.captionStrong, color = quiet)
            }
            Text(row.text, style = Tokens.Typography.body, color = ink)
            Row(Modifier.align(Alignment.End), horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x1)) {
                Text(time.format(row.sentAt), style = Tokens.Typography.caption, color = quiet)
                if (row.fromMe) {
                    Text(stringResource(row.status.label()), style = Tokens.Typography.caption, color = quiet)
                }
            }
        }
    }
}

private fun MessageStatus.label() =
    when (this) {
        MessageStatus.PENDING, MessageStatus.UNKNOWN -> R.string.status_pending
        MessageStatus.WAITING_NETWORK -> R.string.status_waiting
        MessageStatus.SENT -> R.string.status_sent
        MessageStatus.DELIVERED -> R.string.status_delivered
        MessageStatus.READ -> R.string.status_read
        MessageStatus.FAILED_RETRYABLE, MessageStatus.FAILED_PERMANENT -> R.string.status_failed
    }
