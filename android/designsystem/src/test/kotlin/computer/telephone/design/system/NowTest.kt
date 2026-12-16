package computer.telephone.design.system

import android.content.Context
import android.content.Intent
import android.os.Looper
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.v2.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

// The moment a list says its times from is read again when the date changes, so the times say the new day.
@RunWith(RobolectricTestRunner::class)
class NowTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun aChangeOfDateReadsTheClockAgain() {
        val clock = MovingClock(sampleNow)
        lateinit var context: Context
        var now: ZonedDateTime? = null
        compose.setContent {
            context = LocalContext.current
            now = rememberNow(clock)
        }
        compose.waitForIdle()
        clock.instant = sampleNow.plus(Duration.ofDays(1))

        context.sendBroadcast(Intent(Intent.ACTION_DATE_CHANGED))
        shadowOf(Looper.getMainLooper()).idle()
        compose.waitForIdle()

        assertEquals("now was read again after the date changed", clock.instant, checkNotNull(now).toInstant())
    }

    // A clock in UTC that reads the moment it is set to.
    private class MovingClock(
        var instant: Instant,
    ) : Clock() {
        override fun getZone(): ZoneId = ZoneOffset.UTC

        override fun withZone(zone: ZoneId): Clock = this

        override fun instant(): Instant = instant
    }
}
