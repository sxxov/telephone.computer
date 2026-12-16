import SwiftUI

extension EnvironmentValues {
    /// The calendar a person's times and days are said in: the environment's calendar, in the environment's zone and
    /// locale, which a snapshot pins.
    public var personCalendar: Calendar {
        var calendar = calendar
        calendar.timeZone = timeZone
        calendar.locale = locale
        return calendar
    }
}
