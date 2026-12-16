import Foundation

extension Date {
    /// The day this moment falls on, as a person says it from now: "Today", "Yesterday", the weekday within the last
    /// week, else the date ("December 10, 2026"), in the calendar's zone and locale. A day chip says it, and the chat
    /// list's row time may grow from it. It takes now rather than reading the clock, because "Today" changes at
    /// midnight and the core keeps no clock in a timeline. The weekday stops a day short of a week, where it would
    /// name today's own weekday.
    public nonisolated func formatDay(relativeTo now: Date, in calendar: Calendar) -> String {
        let locale = calendar.locale ?? .current
        let days =
            calendar.dateComponents([.day], from: calendar.startOfDay(for: self), to: calendar.startOfDay(for: now))
            .day ?? 0
        let week = calendar.range(of: .weekday, in: .weekOfYear, for: now)?.count ?? 0
        let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        if days == 0 || days == 1 {
            let relative = RelativeDateTimeFormatter()
            relative.calendar = calendar
            relative.locale = locale
            relative.dateTimeStyle = .named
            relative.formattingContext = .beginningOfSentence
            return relative.localizedString(from: DateComponents(day: -days))
        }
        if days > 1 && days < week {
            return formatted(style.weekday(.wide))
        }
        return formatted(style.day().month(.wide).year())
    }
}
