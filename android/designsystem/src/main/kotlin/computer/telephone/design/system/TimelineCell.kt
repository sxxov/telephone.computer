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

// TimelineCell is one row of the conversation as the timeline draws it: the row's Bubble, or its SuggestionGroup while
// the row carries suggestions (SU-2), under its day's chip when the row is the first of its day. The core decides which
// row opens a day, in the device's zone, so the timeline holds one row a message and no row of its own for a day; day
// is that day as the timeline says it ("Today"), drawn only above such a row. The group stands in the bubble's place,
// since it draws the message itself, so suggestions arriving or leaving change the one row the list holds, and move
// through the list's own item animation. While the reply sheet is open on the row, the sheet takes over from the group
// (SU-3), so the cell draws the row's Bubble; the group comes back when the sheet shrinks into the strip or the reply
// ends. time is the row's time as the timeline formats it. A row's gestures go on this cell, so they take the chip and
// the bubble as one.
@Composable
fun TimelineCell(
    row: TimelineRow,
    time: String,
    day: String,
    modifier: Modifier = Modifier,
    inputs: CellInputs = CellInputs(),
) {
    Column(modifier) {
        if (row.opensDay) {
            TimelineNote(day)
        }
        if (row.suggestions != null && !inputs.sheetOpen) {
            SuggestionGroup(row, time, inputs.reply)
        } else {
            Bubble(row, time, actions = inputs.bubble)
        }
    }
}

// CellInputs are what a cell takes beyond its row and its words: what its Bubble does, what its suggestion group's rows
// do while it draws one, and whether the reply sheet is open on its row.
class CellInputs(
    val bubble: BubbleActions = BubbleActions(),
    val reply: ReplyActions = ReplyActions(),
    val sheetOpen: Boolean = false,
)

@BoardPreviews
@Composable
private fun TimelineCellPreview() {
    Board(Page.Conversation) {
        Sample("Today: the day's first message under its chip, the next without one") {
            DaySample(sampleNow, "Are you still coming tonight?", "Yes! Leaving work now")
        }
        Sample("Yesterday") {
            DaySample(moveBack(sampleNow, days = 1), "Did you get home all right?", "Just about, the trains were slow")
        }
        Sample("A weekday, within the last week") {
            DaySample(moveBack(sampleNow, days = WEEKDAY_DAYS_AGO), "Lunch on Friday?", "Friday works")
        }
        Sample("The date, a week or more ago this year") {
            DaySample(moveBack(sampleNow, days = DATE_DAYS_AGO), "Happy birthday!", "Thank you!")
        }
        Sample("The date with its year, from an earlier year") {
            DaySample(moveBack(sampleNow, days = EARLIER_YEAR_DAYS_AGO), "See you next year", "See you then")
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
        Sample("A message with suggestions: their group in its bubble's place, under the day's chip") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                BoardCell(
                    makeSampleRow("Are we still on for lunch tomorrow?").copy(
                        opensDay = true,
                        suggestions =
                            makeSampleSuggestions(
                                "Yes! 12:15 at the usual place?",
                                "Can we push it to Friday instead?",
                            ),
                    ),
                    Instant.parse("2026-12-17T09:38:00Z"),
                )
                BoardCell(makeSampleRow("Let me check", fromMe = true), Instant.parse("2026-12-17T09:40:00Z"))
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
        formatDay(sentAt, sampleNow, ZoneOffset.UTC, Locale.US),
    )
}

// How long before the samples' now its weekday and its dates were sent: inside the last week, past it in this year, and
// in the year before.
private const val WEEKDAY_DAYS_AGO = 3L
private const val DATE_DAYS_AGO = 40L
private const val EARLIER_YEAR_DAYS_AGO = 376L
