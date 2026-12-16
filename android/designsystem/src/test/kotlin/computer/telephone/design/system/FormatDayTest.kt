package computer.telephone.design.system

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.Locale

// A day's label, as the date chip above its first message says it, read in Kolkata at half past midnight on a Thursday:
// a zone where that moment is still the day before in UTC, so a label taken from UTC's day reads wrong. Robolectric,
// because the label comes from the platform's ICU formatter, which the plain JVM lacks.
@RunWith(RobolectricTestRunner::class)
class FormatDayTest {
    private val zone = ZoneId.of("Asia/Kolkata")
    private val now = LocalDateTime.of(2026, 12, 17, 0, 30).atZone(zone).toInstant()

    private fun formatDayOf(
        year: Int,
        month: Int,
        day: Int,
        hour: Int,
        minute: Int,
    ) = formatDay(LocalDateTime.of(year, month, day, hour, minute).atZone(zone).toInstant(), now, zone, Locale.US)

    @Test
    fun aMessageSentSinceMidnightIsToday() = assertEquals("Today", formatDayOf(2026, 12, 17, 0, 5))

    @Test
    fun aMessageSentJustBeforeMidnightIsYesterday() = assertEquals("Yesterday", formatDayOf(2026, 12, 16, 23, 55))

    @Test
    fun aMessageWithinTheLastWeekIsItsWeekday() {
        assertEquals("Tuesday", formatDayOf(2026, 12, 15, 9, 41))
        assertEquals("Friday", formatDayOf(2026, 12, 11, 9, 41))
    }

    @Test
    fun aMessageAWeekOrMoreAgoIsItsDate() {
        assertEquals("December 10, 2026", formatDayOf(2026, 12, 10, 9, 41))
        assertEquals("December 6, 2025", formatDayOf(2025, 12, 6, 9, 41))
    }
}
