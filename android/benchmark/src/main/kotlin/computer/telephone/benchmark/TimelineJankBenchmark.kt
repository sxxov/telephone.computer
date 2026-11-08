package computer.telephone.benchmark

import android.content.Intent
import android.os.SystemClock
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import computer.telephone.feature.conversation.COMPOSER
import computer.telephone.feature.conversation.REPLIES
import computer.telephone.feature.conversation.TIMELINE
import org.junit.Rule
import org.junit.Test

// The conversation's frames while the stream plays into it (RFC 6.4): its prepends, inserts and sends arrive as the
// person flings back through history and down again, raises the keyboard and scrolls over it, drags the keyboard away
// from the list, and opens and closes the reply sheet. Each iteration starts the app from a killed process, compiled
// ahead of time as a profile would compile it after install, and replays the stream from its snapshot.
class TimelineJankBenchmark {
    @get:Rule
    val benchmark = MacrobenchmarkRule()

    // The app under test, by the id in the APK this run installs (BenchmarkConvention).
    private val target = BuildConfig.TARGET_APPLICATION_ID

    @Test
    fun theTimelineOverTheStream() =
        benchmark.measureRepeated(
            packageName = target,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Full(),
            // A startup mode kills the app between setupBlock and the measured block, as a startup benchmark needs;
            // here setupBlock starts the app itself, from a killed process.
            startupMode = null,
            iterations = ITERATIONS,
            setupBlock = {
                // An emulator's keyboard is a hardware one, which hides the on-screen keyboard unless asked.
                device.executeShellCommand("settings put secure show_ime_with_hard_keyboard 1")
                killProcess()
                pressHome()
                startActivityAndWait(Intent().setClassName(target, HARNESS).putExtra(INTERVAL, INTERVAL_MS))
                device.wait(Until.hasObject(By.res(TIMELINE)), TIMEOUT_MS)
            },
        ) {
            val timeline = find(TIMELINE)
            // Back through history while older rows load above, then down to the newest as new ones arrive.
            repeat(FLINGS) { timeline.fling(Direction.UP) }
            repeat(FLINGS) { timeline.fling(Direction.DOWN) }
            settle()
            // The keyboard rises and the list shrinks with it; the list scrolls over it.
            find(COMPOSER).click()
            settle()
            timeline.fling(Direction.UP)
            timeline.fling(Direction.DOWN)
            settle()
            // Dragging the list down at the newest takes the keyboard with it.
            find(TIMELINE).swipe(Direction.DOWN, SWIPE)
            settle()
            // The reply sheet opens over the composer, and closes.
            find(REPLIES).click()
            settle()
            find(REPLIES).click()
            settle()
        }

    private fun MacrobenchmarkScope.find(tag: String): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.res(tag)), TIMEOUT_MS)) {
            "a tagged part of the conversation is not on screen"
        }

    // settle lets a motion finish while the stream keeps playing, which UiAutomator's idle wait would wait out.
    private fun settle() = SystemClock.sleep(SETTLE_MS)

    private companion object {
        const val HARNESS = "computer.telephone.app.TimelineHarnessActivity"
        const val INTERVAL = "interval"

        // The stream's 602 updates after its snapshot play out within one iteration's gestures: about 24 seconds.
        const val INTERVAL_MS = 40L

        const val ITERATIONS = 5
        const val FLINGS = 4
        const val SWIPE = 0.6f
        const val SETTLE_MS = 800L
        const val TIMEOUT_MS = 10_000L
    }
}
