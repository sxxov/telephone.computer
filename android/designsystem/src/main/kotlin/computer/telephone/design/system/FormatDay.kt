package computer.telephone.design.system

import android.icu.text.DisplayContext
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.ChronoUnit
import java.util.Locale

// formatDay is the day a moment falls on, as a person says it from now: "Today", "Yesterday", the weekday within the
// last week, else the date ("December 10, 2026"), in the given zone and locale. A day chip says it, and the chat
// list's row time may grow from it. It takes now rather than reading the clock, because "Today" changes at midnight
// and the core keeps no clock in a timeline. The weekday stops a day short of a week, where it would name today's own
// weekday.
fun formatDay(
    day: Instant,
    now: Instant,
    zone: ZoneId,
    locale: Locale,
): String {
    val date = day.atZone(zone).toLocalDate()
    val days = ChronoUnit.DAYS.between(date, now.atZone(zone).toLocalDate())
    return when {
        days == 0L -> formatRelativeDay(RelativeDateTimeFormatter.Direction.THIS, locale)
        days == 1L -> formatRelativeDay(RelativeDateTimeFormatter.Direction.LAST, locale)
        days > 1 && days < DayOfWeek.entries.size -> date.format(DateTimeFormatter.ofPattern(WEEKDAY, locale))
        else -> date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale))
    }
}

// formatRelativeDay is today or yesterday as the platform names it, capitalised as a label starts.
private fun formatRelativeDay(
    direction: RelativeDateTimeFormatter.Direction,
    locale: Locale,
): String =
    RelativeDateTimeFormatter
        .getInstance(
            ULocale.forLocale(locale),
            null,
            RelativeDateTimeFormatter.Style.LONG,
            DisplayContext.CAPITALIZATION_FOR_BEGINNING_OF_SENTENCE,
        ).format(direction, RelativeDateTimeFormatter.AbsoluteUnit.DAY)

// The weekday's whole name, in the form that stands alone rather than inside a date.
private const val WEEKDAY = "cccc"
