import CoreClient
import SwiftUI

/// TimelineCell is one row of the conversation as the timeline draws it: the row's Bubble, or its SuggestionGroup while
/// the row carries suggestions (SU-2), under its day's chip when the row is the first of its day. The core decides
/// which row opens a day, in the device's zone, so the timeline holds one row a message and no row of its own for a
/// day; day is that day as the timeline says it ("Today"), drawn only above such a row. The group stands in the
/// bubble's place, since it draws the message itself, so suggestions arriving or leaving change the one row the list
/// holds, and move through the list's own item animation. While the reply sheet is open on the row, the sheet takes
/// over from the group (SU-3), so the cell draws the row's Bubble; the group comes back when the sheet shrinks into the
/// strip or the reply ends. A row's gestures go on this cell, so they take the chip and the bubble as one.
public struct TimelineCell: View {
    private let row: TimelineRow
    private let time: String
    private let day: String
    private let onMemories: (() -> Void)?
    private let onRetry: (() -> Void)?
    private let reply: ReplyActions
    private let sheetOpen: Bool

    /// time is the row's time and day its day, each as the timeline formats it; onMemories and onRetry are the
    /// Bubble's, and reply what the suggestion group's rows do. sheetOpen says the reply sheet is open on this row.
    public init(
        _ row: TimelineRow,
        time: String,
        day: String,
        onMemories: (() -> Void)? = nil,
        onRetry: (() -> Void)? = nil,
        reply: ReplyActions = ReplyActions(),
        sheetOpen: Bool = false
    ) {
        self.row = row
        self.time = time
        self.day = day
        self.onMemories = onMemories
        self.onRetry = onRetry
        self.reply = reply
        self.sheetOpen = sheetOpen
    }

    public var body: some View {
        VStack(spacing: 0) {
            if row.opensDay {
                TimelineNote(day)
            }
            if row.suggestions != nil, !sheetOpen {
                SuggestionGroup(message: row, time: time, actions: reply)
            } else {
                Bubble(row, time: time, onMemories: onMemories, onRetry: onRetry)
            }
        }
    }
}

#if DEBUG
    struct TimelineCellBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Today: the day's first message under its chip, the next without one") {
                    pair(days: 0, "Are you still coming tonight?", "Yes! Leaving work now")
                }
                Sample("Yesterday") {
                    pair(days: 1, "Did you get home all right?", "Just about, the trains were slow")
                }
                Sample("A weekday, within the last week") {
                    pair(days: 3, "Lunch on Friday?", "Friday works")
                }
                Sample("The date, a week or more ago this year") {
                    pair(days: 40, "Happy birthday!", "Thank you!")
                }
                Sample("The date with its year, from an earlier year") {
                    pair(days: 376, "See you next year", "See you then")
                }
                Sample("At a day's turn: yesterday's last message, then Today's chip over today's first") {
                    VStack(spacing: 0) {
                        makeCell(.makeSample("Night!", fromMe: true), sentAt: makeMoment(days: 1, hour: 23, minute: 12))
                        makeCell(
                            .makeSample("Morning! Coffee later?") { $0.opensDay = true },
                            sentAt: makeMoment(days: 0, hour: 7, minute: 58))
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("A message with suggestions: their group in its bubble's place, under the day's chip") {
                    VStack(spacing: 0) {
                        makeCell(
                            .makeSample("Are we still on for lunch tomorrow?") {
                                $0.opensDay = true
                                $0.suggestions = .makeSample([
                                    "Yes! 12:15 at the usual place?", "Can we push it to Friday instead?",
                                ])
                            },
                            sentAt: makeMoment(days: 0, hour: 9, minute: 38))
                        makeCell(
                            .makeSample("Let me check", fromMe: true), sentAt: makeMoment(days: 0, hour: 9, minute: 40))
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }

        /// The board reads its times and days at one moment in one zone and locale, so its images say the same words
        /// on any day and on any host.
        private static let calendar: Calendar = {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            calendar.locale = Locale(identifier: "en_US")
            return calendar
        }()

        /// An incoming message that opens a day so many days before now, and the person's own answer a minute later.
        private func pair(days: Int, _ first: String, _ answer: String) -> some View {
            let sentAt = Self.calendar.date(byAdding: .day, value: -days, to: Date.sampleNow)!
            return VStack(spacing: 0) {
                makeCell(.makeSample(first) { $0.opensDay = true }, sentAt: sentAt)
                makeCell(.makeSample(answer, fromMe: true), sentAt: sentAt.addingTimeInterval(60))
            }
            .padding(.horizontal, Tokens.Layout.screenMarginList)
        }

        /// A moment so many days before now, at an hour and minute.
        private func makeMoment(days: Int, hour: Int, minute: Int) -> Date {
            let day = Self.calendar.date(byAdding: .day, value: -days, to: Date.sampleNow)!
            return Self.calendar.date(bySettingHour: hour, minute: minute, second: 0, of: day)!
        }

        /// A row sent at a moment, with its time and day as the timeline says them in the board's calendar.
        private func makeCell(_ row: TimelineRow, sentAt: Date) -> TimelineCell {
            var sent = row
            sent.sentAt = sentAt
            return TimelineCell(
                sent, time: sentAt.formatTime(in: Self.calendar),
                day: sentAt.formatDay(relativeTo: Date.sampleNow, in: Self.calendar))
        }
    }

    #Preview("TimelineCell") { TimelineCellBoard() }
#endif
