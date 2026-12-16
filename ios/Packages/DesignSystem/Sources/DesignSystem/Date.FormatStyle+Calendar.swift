import Foundation

extension Date.FormatStyle {
    /// A style with no field yet, in the calendar's zone and locale, for a label to add its fields to.
    nonisolated init(_ calendar: Calendar) {
        self.init(locale: calendar.locale ?? .current, calendar: calendar, timeZone: calendar.timeZone)
    }
}
