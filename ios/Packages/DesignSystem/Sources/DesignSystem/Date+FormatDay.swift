import Foundation

extension Date {
    /// The day this moment falls on, as a person says it from now: "Today", "Yesterday", the weekday within the last
    /// week, else the short weekday and date ("Sat, Nov 7"), with the year only for an earlier year
    /// ("Sat, Nov 7, 2025"), as WhatsApp on iOS is read to say it (C150), in the calendar's zone and in the locale's
    /// own pattern for those fields. A day chip says it. It takes now rather than reading the clock, because "Today"
    /// changes at midnight and the core keeps no clock in a timeline.
    public nonisolated func formatDay(relativeTo now: Date, in calendar: Calendar) -> String {
        switch measureDaysAgo(from: now, in: calendar) {
        case .today: return formatNamedDay(daysAgo: 0, in: calendar)
        case .yesterday: return formatNamedDay(daysAgo: 1, in: calendar)
        case .lastWeek: return formatted(Date.FormatStyle(calendar).weekday(.wide))
        case .earlier:
            let date = Date.FormatStyle(calendar).weekday(.abbreviated).month(.abbreviated).day()
            if calendar.isDate(self, equalTo: now, toGranularity: .year) {
                return formatted(date)
            }
            return formatted(date.year())
        }
    }

    /// Which of a label's days this moment falls on, counted in the calendar's days back from now's. The last week
    /// stops a day short of a week, where its weekday would name today's own.
    nonisolated func measureDaysAgo(from now: Date, in calendar: Calendar) -> DaysAgo {
        let days =
            calendar.dateComponents([.day], from: calendar.startOfDay(for: self), to: calendar.startOfDay(for: now))
            .day ?? 0
        let week = calendar.range(of: .weekday, in: .weekOfYear, for: now)?.count ?? 0
        switch days {
        case 0: return .today
        case 1: return .yesterday
        case let days where days > 1 && days < week: return .lastWeek
        default: return .earlier
        }
    }

    /// Today or yesterday as the calendar's locale names it, capitalised as a label starts.
    nonisolated func formatNamedDay(daysAgo: Int, in calendar: Calendar) -> String {
        let relative = RelativeDateTimeFormatter()
        relative.calendar = calendar
        relative.locale = calendar.locale ?? .current
        relative.dateTimeStyle = .named
        relative.formattingContext = .beginningOfSentence
        return relative.localizedString(from: DateComponents(day: -daysAgo))
    }

    /// The days a day or time label tells apart, each said its own way.
    enum DaysAgo {
        case today
        case yesterday
        case lastWeek
        /// A week or more ago, or a moment after now, which a label says by its date.
        case earlier
    }
}
