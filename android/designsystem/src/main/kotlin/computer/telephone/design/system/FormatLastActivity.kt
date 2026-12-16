package computer.telephone.design.system

import android.icu.text.RelativeDateTimeFormatter
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

// formatLastActivity is a chat's last activity as the chat list's row says it from now, as WhatsApp's list does (C150):
// its time today, in time's pattern and zone ("9:41 AM"), "Yesterday", the weekday within the last week, else the
// short date ("12/10/26"), in locale's patterns. It takes now rather than reading the clock, so the list says it again
// when the day changes.
fun formatLastActivity(
    activity: Instant,
    now: Instant,
    time: DateTimeFormatter,
    locale: Locale,
): String {
    val date = activity.atZone(time.zone).toLocalDate()
    return when (measureDaysAgo(activity, now, time.zone)) {
        DaysAgo.Today -> time.format(activity)
        DaysAgo.Yesterday -> formatRelativeDay(RelativeDateTimeFormatter.Direction.LAST, locale)
        DaysAgo.LastWeek -> date.format(DateTimeFormatter.ofPattern(WEEKDAY, locale))
        DaysAgo.Earlier -> date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(locale))
    }
}
