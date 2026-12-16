package computer.telephone.design.system

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// A chat row's time, as the chat list says a chat's last activity, read in Kolkata at half past midnight on a Thursday:
// a zone where that moment is still the day before in UTC, so a label taken from UTC's day reads wrong, and just past a
// midnight, so the minutes either side of it fall on two days. Robolectric, because "Yesterday" comes from the
// platform's ICU formatter, which the plain JVM lacks.
@RunWith(RobolectricTestRunner::class)
class FormatLastActivityTest {
    private val zone = ZoneId.of("Asia/Kolkata")
    private val now = LocalDateTime.of(2026, 12, 17, 0, 30).atZone(zone).toInstant()
    private val time = DateTimeFormatter.ofPattern("h:mm a", Locale.US).withZone(zone)

    private fun formatLastActivityOf(
        year: Int,
        month: Int,
        day: Int,
        hour: Int,
        minute: Int,
    ) = formatLastActivity(
        LocalDateTime.of(year, month, day, hour, minute).atZone(zone).toInstant(),
        now,
        time,
        Locale.US,
    )

    @Test
    fun activitySinceMidnightIsItsTime() = assertEquals("12:05 AM", formatLastActivityOf(2026, 12, 17, 0, 5))

    @Test
    fun activityJustBeforeMidnightIsYesterday() = assertEquals("Yesterday", formatLastActivityOf(2026, 12, 16, 23, 55))

    @Test
    fun activityWithinTheLastWeekIsItsWeekday() {
        assertEquals("Tuesday", formatLastActivityOf(2026, 12, 15, 9, 41))
        assertEquals("Friday", formatLastActivityOf(2026, 12, 11, 9, 41))
    }

    @Test
    fun activityAWeekOrMoreAgoIsItsShortDate() {
        assertEquals("12/10/26", formatLastActivityOf(2026, 12, 10, 9, 41))
        assertEquals("12/6/25", formatLastActivityOf(2025, 12, 6, 9, 41))
    }
}
