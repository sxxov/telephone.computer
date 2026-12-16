import Foundation

extension Date {
    /// A chat's last activity as the chat list's row says it from now, as WhatsApp's list does (C150): its time today
    /// ("9:41 AM"), "Yesterday", the weekday within the last week, else the short date ("12/10/26"), in the calendar's
    /// zone and in its locale's own patterns. It takes now rather than reading the clock, so the list says it again
    /// when the day changes.
    public nonisolated func formatLastActivity(relativeTo now: Date, in calendar: Calendar) -> String {
        switch measureDaysAgo(from: now, in: calendar) {
        case .today: return formatTime(in: calendar)
        case .yesterday: return formatNamedDay(daysAgo: 1, in: calendar)
        case .lastWeek: return formatted(Date.FormatStyle(calendar).weekday(.wide))
        case .earlier: return formatted(Date.FormatStyle(calendar).year(.twoDigits).month(.defaultDigits).day())
        }
    }
}
