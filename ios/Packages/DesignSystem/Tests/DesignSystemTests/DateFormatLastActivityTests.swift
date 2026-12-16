import Foundation
import Testing

@testable import DesignSystem

/// A chat row's time, as the chat list says a chat's last activity, read in Kolkata at half past midnight on a
/// Thursday: a zone where that moment is still the day before in UTC, so a label taken from UTC's day reads wrong, and
/// just past a midnight, so the minutes either side of it fall on two days.
struct DateFormatLastActivityTests {
    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kolkata")!
        calendar.locale = Locale(identifier: "en_US")
        return calendar
    }()

    private static let now = makeDate(2026, 12, 17, 0, 30)

    private static func makeDate(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))!
    }

    private func formatLastActivity(_ date: Date) -> String {
        date.formatLastActivity(relativeTo: Self.now, in: Self.calendar)
    }

    @Test func activitySinceMidnightIsItsTime() {
        #expect(formatLastActivity(Self.makeDate(2026, 12, 17, 0, 5)) == "12:05\u{202F}AM")
    }

    @Test func activityJustBeforeMidnightIsYesterday() {
        #expect(formatLastActivity(Self.makeDate(2026, 12, 16, 23, 55)) == "Yesterday")
    }

    @Test func activityWithinTheLastWeekIsItsWeekday() {
        #expect(formatLastActivity(Self.makeDate(2026, 12, 15, 9, 41)) == "Tuesday")
        #expect(formatLastActivity(Self.makeDate(2026, 12, 11, 9, 41)) == "Friday")
    }

    @Test func activityAWeekOrMoreAgoIsItsShortDate() {
        #expect(formatLastActivity(Self.makeDate(2026, 12, 10, 9, 41)) == "12/10/26")
        #expect(formatLastActivity(Self.makeDate(2025, 12, 6, 9, 41)) == "12/6/25")
    }
}
