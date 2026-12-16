import Foundation

extension Date {
    /// The time of day this moment shows, as the person's clock shows it ("9:41 AM"), in the calendar's zone and
    /// locale: a bubble's time. The timeline reads it in the person's calendar, and a board or snapshot in a pinned
    /// one.
    public nonisolated func formatTime(in calendar: Calendar) -> String {
        formatted(
            Date.FormatStyle(
                date: .omitted, time: .shortened, locale: calendar.locale ?? .current, calendar: calendar,
                timeZone: calendar.timeZone))
    }
}
