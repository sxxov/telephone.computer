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
// last week, else the date ("December 10, 2026"), in the given zone and locale. A day chip says it. It takes now rather
// than reading the clock, because "Today" changes at midnight and the core keeps no clock in a timeline.
fun formatDay(
    day: Instant,
    now: Instant,
    zone: ZoneId,
    locale: Locale,
): String {
    val date = day.atZone(zone).toLocalDate()
    return when (measureDaysAgo(day, now, zone)) {
        DaysAgo.Today -> formatRelativeDay(RelativeDateTimeFormatter.Direction.THIS, locale)
        DaysAgo.Yesterday -> formatRelativeDay(RelativeDateTimeFormatter.Direction.LAST, locale)
        DaysAgo.LastWeek -> date.format(DateTimeFormatter.ofPattern(WEEKDAY, locale))
        DaysAgo.Earlier -> date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale))
    }
}

// The days a day or time label tells apart, each said its own way. Earlier is a week or more ago, or a moment after
// now, which a label says by its date.
internal enum class DaysAgo { Today, Yesterday, LastWeek, Earlier }

// measureDaysAgo is which of a label's days a moment falls on, counted in zone's days back from now's. The last week
// stops a day short of a week, where its weekday would name today's own.
internal fun measureDaysAgo(
    day: Instant,
    now: Instant,
    zone: ZoneId,
): DaysAgo {
    val days = ChronoUnit.DAYS.between(day.atZone(zone).toLocalDate(), now.atZone(zone).toLocalDate())
    return when {
        days == 0L -> DaysAgo.Today
        days == 1L -> DaysAgo.Yesterday
        days > 1 && days < DayOfWeek.entries.size -> DaysAgo.LastWeek
        else -> DaysAgo.Earlier
    }
}

// formatRelativeDay is today or yesterday as the platform names it, capitalised as a label starts.
internal fun formatRelativeDay(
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
internal const val WEEKDAY = "cccc"
