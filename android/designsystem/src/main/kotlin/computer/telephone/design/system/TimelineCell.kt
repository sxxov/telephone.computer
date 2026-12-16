package computer.telephone.design.system

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import computer.telephone.core.client.TimelineRow
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.Locale

// TimelineCell is one row of the conversation as the timeline draws it: the row's Bubble, under its day's chip when the
// row is the first of its day. The core decides which row opens a day, in the device's zone, so the timeline holds one
// row a message and no row of its own for a day; day is that day as the timeline says it ("Today"), drawn only above
// such a row. time is the row's time as the timeline formats it, and actions are its Bubble's. A row's gestures go on
// this cell, so they take the chip and the bubble as one.
@Composable
fun TimelineCell(
    row: TimelineRow,
    time: String,
    day: String,
    modifier: Modifier = Modifier,
    actions: BubbleActions = BubbleActions(),
) {
    Column(modifier) {
        if (row.opensDay) {
            TimelineNote(day)
        }
        Bubble(row, time, actions = actions)
    }
}

@BoardPreviews
@Composable
private fun TimelineCellPreview() {
    Board(Page.Conversation) {
        Sample("Today: the day's first message under its chip, the next without one") {
            DaySample(0, "Are you still coming tonight?", "Yes! Leaving work now")
        }
        Sample("Yesterday") { DaySample(1, "Did you get home all right?", "Just about, the trains were slow") }
        Sample("A weekday, within the last week") { DaySample(WEEKDAY_DAYS_AGO, "Lunch on Friday?", "Friday works") }
        Sample("The date, a week or more ago") { DaySample(DATE_DAYS_AGO, "Happy birthday!", "Thank you!") }
    }
}

// An incoming message that opens a day so many days before the board's now, and the person's own answer the same day.
// The board reads its days at one moment in one zone and locale, so its images say the same words on any day.
@Composable
private fun DaySample(
    daysAgo: Long,
    first: String,
    answer: String,
) {
    val sentAt = boardNow.minus(daysAgo, ChronoUnit.DAYS)
    val day = formatDay(sentAt, boardNow, ZoneOffset.UTC, Locale.US)
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        TimelineCell(makeSampleRow(first).copy(sentAt = sentAt, opensDay = true), "09:41", day)
        TimelineCell(makeSampleRow(answer, fromMe = true).copy(sentAt = sentAt), "09:42", day)
    }
}

private val boardNow = Instant.parse("2026-12-17T09:41:00Z")

// How long before the board's now its weekday and its date were sent: inside the last week, and well past it.
private const val WEEKDAY_DAYS_AGO = 3L
private const val DATE_DAYS_AGO = 40L
