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
                    pair(day: 0, "Are you still coming tonight?", "Yes! Leaving work now")
                }
                Sample("Yesterday") {
                    pair(day: 1, "Did you get home all right?", "Just about, the trains were slow")
                }
                Sample("A weekday, within the last week") {
                    pair(day: 3, "Lunch on Friday?", "Friday works")
                }
                Sample("The date, a week or more ago") {
                    pair(day: 40, "Happy birthday!", "Thank you!")
                }
            }
        }

        /// The board reads its days at one moment in one zone and locale, so its images say the same words on any day.
        private static let calendar: Calendar = {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            calendar.locale = Locale(identifier: "en_US")
            return calendar
        }()
        private static let now = calendar.date(
            from: DateComponents(year: 2026, month: 12, day: 17, hour: 9, minute: 41))!

        /// An incoming message that opens a day so many days before now, and the person's own answer the same day.
        private func pair(day: Int, _ first: String, _ answer: String) -> some View {
            let sentAt = Self.calendar.date(byAdding: .day, value: -day, to: Self.now)!
            let label = sentAt.formatDay(relativeTo: Self.now, in: Self.calendar)
            return VStack(spacing: 0) {
                TimelineCell(
                    .makeSample(first) {
                        $0.sentAt = sentAt
                        $0.opensDay = true
                    }, time: "09:41", day: label)
                TimelineCell(.makeSample(answer, fromMe: true) { $0.sentAt = sentAt }, time: "09:42", day: label)
            }
            .padding(.horizontal, Tokens.Layout.screenMarginList)
        }
    }

    #Preview("TimelineCell") { TimelineCellBoard() }
#endif
