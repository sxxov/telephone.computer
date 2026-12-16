import CoreClient
import SwiftUI

/// TimelineCell is one row of the conversation as the timeline draws it: the row's Bubble, under its day's chip when
/// the row is the first of its day. The core decides which row opens a day, in the device's zone, so the timeline
/// holds one row a message and no row of its own for a day; day is that day as the timeline says it ("Today"), drawn
/// only above such a row. A row's gestures go on this cell, so they take the chip and the bubble as one.
public struct TimelineCell: View {
    private let row: TimelineRow
    private let time: String
    private let day: String
    private let onMemories: (() -> Void)?
    private let onRetry: (() -> Void)?

    /// time is the row's time and day its day, each as the timeline formats it; onMemories and onRetry are the
    /// Bubble's.
    public init(
        _ row: TimelineRow,
        time: String,
        day: String,
        onMemories: (() -> Void)? = nil,
        onRetry: (() -> Void)? = nil
    ) {
        self.row = row
        self.time = time
        self.day = day
        self.onMemories = onMemories
        self.onRetry = onRetry
    }

    public var body: some View {
        VStack(spacing: 0) {
            if row.opensDay {
                TimelineNote(day)
            }
            Bubble(row, time: time, onMemories: onMemories, onRetry: onRetry)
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
        private static let now = calendar.date(
            from: DateComponents(year: 2026, month: 12, day: 17, hour: 9, minute: 41))!

        /// An incoming message that opens a day so many days before now, and the person's own answer a minute later.
        private func pair(days: Int, _ first: String, _ answer: String) -> some View {
            let sentAt = Self.calendar.date(byAdding: .day, value: -days, to: Self.now)!
            return VStack(spacing: 0) {
                makeCell(.makeSample(first) { $0.opensDay = true }, sentAt: sentAt)
                makeCell(.makeSample(answer, fromMe: true), sentAt: sentAt.addingTimeInterval(60))
            }
            .padding(.horizontal, Tokens.Layout.screenMarginList)
        }

        /// A moment so many days before now, at an hour and minute.
        private func makeMoment(days: Int, hour: Int, minute: Int) -> Date {
            let day = Self.calendar.date(byAdding: .day, value: -days, to: Self.now)!
            return Self.calendar.date(bySettingHour: hour, minute: minute, second: 0, of: day)!
        }

        /// A row sent at a moment, with its time and day as the timeline says them in the board's calendar.
        private func makeCell(_ row: TimelineRow, sentAt: Date) -> TimelineCell {
            var sent = row
            sent.sentAt = sentAt
            return TimelineCell(
                sent, time: sentAt.formatTime(in: Self.calendar),
                day: sentAt.formatDay(relativeTo: Self.now, in: Self.calendar))
        }
    }

    #Preview("TimelineCell") { TimelineCellBoard() }
#endif
