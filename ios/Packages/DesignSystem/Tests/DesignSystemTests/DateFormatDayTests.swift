import Foundation
import Testing

@testable import DesignSystem

/// A day's label, as the date chip above its first message says it, read in Kolkata at half past midnight on a
/// Thursday: a zone where that moment is still the day before in UTC, so a label taken from UTC's day reads wrong.
struct DateFormatDayTests {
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

    private func formatDay(_ date: Date) -> String {
        date.formatDay(relativeTo: Self.now, in: Self.calendar)
    }

    @Test func aMessageSentSinceMidnightIsToday() {
        #expect(formatDay(Self.makeDate(2026, 12, 17, 0, 5)) == "Today")
    }

    @Test func aMessageSentJustBeforeMidnightIsYesterday() {
        #expect(formatDay(Self.makeDate(2026, 12, 16, 23, 55)) == "Yesterday")
    }

    @Test func aMessageWithinTheLastWeekIsItsWeekday() {
        #expect(formatDay(Self.makeDate(2026, 12, 15, 9, 41)) == "Tuesday")
        #expect(formatDay(Self.makeDate(2026, 12, 11, 9, 41)) == "Friday")
    }

    @Test func aMessageAWeekOrMoreAgoThisYearIsItsWeekdayAndDateWithoutTheYear() {
        #expect(formatDay(Self.makeDate(2026, 12, 10, 9, 41)) == "Thu, Dec 10")
        #expect(formatDay(Self.makeDate(2026, 1, 1, 9, 41)) == "Thu, Jan 1")
    }

    @Test func aMessageFromAnEarlierYearIsItsWeekdayAndDateWithTheYear() {
        #expect(formatDay(Self.makeDate(2025, 12, 6, 9, 41)) == "Sat, Dec 6, 2025")
        #expect(formatDay(Self.makeDate(2025, 12, 31, 23, 59)) == "Wed, Dec 31, 2025")
    }
}
