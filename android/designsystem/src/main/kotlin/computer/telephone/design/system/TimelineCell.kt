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
            DaySample(boardNow, "Are you still coming tonight?", "Yes! Leaving work now")
        }
        Sample("Yesterday") {
            DaySample(moveBack(1), "Did you get home all right?", "Just about, the trains were slow")
        }
        Sample("A weekday, within the last week") {
            DaySample(moveBack(WEEKDAY_DAYS_AGO), "Lunch on Friday?", "Friday works")
        }
        Sample("The date, a week or more ago this year") {
            DaySample(moveBack(DATE_DAYS_AGO), "Happy birthday!", "Thank you!")
        }
        Sample("The date with its year, from an earlier year") {
            DaySample(moveBack(EARLIER_YEAR_DAYS_AGO), "See you next year", "See you then")
        }
        Sample("At a day's turn: yesterday's last message, then Today's chip over today's first") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                BoardCell(makeSampleRow("Night!", fromMe = true), Instant.parse("2026-12-16T23:12:00Z"))
                BoardCell(
                    makeSampleRow("Morning! Coffee later?").copy(opensDay = true),
                    Instant.parse("2026-12-17T07:58:00Z"),
                )
            }
        }
    }
}

// An incoming message that opens the day of sentAt, and the person's own answer a minute later.
@Composable
private fun DaySample(
    sentAt: Instant,
    first: String,
    answer: String,
) {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        BoardCell(makeSampleRow(first).copy(opensDay = true), sentAt)
        BoardCell(makeSampleRow(answer, fromMe = true), sentAt.plus(1, ChronoUnit.MINUTES))
    }
}

// A row sent at a moment, with its time and day as the timeline says them. The board reads both at one moment in one
// zone and locale, so its images say the same words on any day and on any host.
@Composable
private fun BoardCell(
    row: TimelineRow,
    sentAt: Instant,
) {
    val time = rememberTimeFormat(Locale.US, ZoneOffset.UTC)
    TimelineCell(
        row.copy(sentAt = sentAt),
        time.format(sentAt),
        formatDay(sentAt, boardNow, ZoneOffset.UTC, Locale.US),
    )
}

private fun moveBack(days: Long) = boardNow.minus(days, ChronoUnit.DAYS)

private val boardNow = Instant.parse("2026-12-17T09:41:00Z")

// How long before the board's now its weekday and its dates were sent: inside the last week, past it in this year, and
// in the year before.
private const val WEEKDAY_DAYS_AGO = 3L
private const val DATE_DAYS_AGO = 40L
private const val EARLIER_YEAR_DAYS_AGO = 376L
