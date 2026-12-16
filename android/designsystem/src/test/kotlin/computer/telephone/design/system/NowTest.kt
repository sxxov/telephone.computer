package computer.telephone.design.system

import android.content.Context
import android.content.Intent
import android.os.Looper
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.v2.createComposeRule
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.ZonedDateTime

// The moment a list says its times from is read again when the date changes, so the times say the new day.
@RunWith(RobolectricTestRunner::class)
class NowTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun aChangeOfDateReadsTheClockAgain() {
        lateinit var context: Context
        var now: ZonedDateTime? = null
        compose.setContent {
            context = LocalContext.current
            now = rememberNow()
        }
        compose.waitForIdle()
        val drawn = checkNotNull(now)
        Thread.sleep(PAUSE_MILLIS)

        context.sendBroadcast(Intent(Intent.ACTION_DATE_CHANGED))
        shadowOf(Looper.getMainLooper()).idle()
        compose.waitForIdle()

        assertTrue("now was read again after the date changed", checkNotNull(now).isAfter(drawn))
    }

    private companion object {
        // Long enough for the clock to have moved past the first read.
        const val PAUSE_MILLIS = 5L
    }
}
