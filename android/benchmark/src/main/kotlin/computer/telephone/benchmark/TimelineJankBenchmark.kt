package computer.telephone.benchmark

import android.content.Intent
import android.content.res.Configuration
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Condition
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import computer.telephone.feature.conversation.COMPOSER
import computer.telephone.feature.conversation.TIMELINE
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

// The conversation's frames while the stream plays into it (RFC 6.4): its prepends, inserts and sends arrive as the
// person flings back through history and down again, raises the keyboard, scrolls over it and puts it away, and as the
// reply sheet opens and closes. Each iteration starts the app from a killed process, compiled ahead of time as a
// profile would compile it after install, and replays the stream from its snapshot. Each step waits for its motion to
// end: a fling for its scroll, the keyboard and the sheet for the list's bottom edge they move.
class TimelineJankBenchmark {
    @get:Rule
    val benchmark = MacrobenchmarkRule()

    // The app under test, by the id in the APK this run installs (BenchmarkConvention).
    private val target = BuildConfig.TARGET_APPLICATION_ID

    // The device's own value of SHOW_IME, kept while the run changes it.
    private var keyboardSetting: String? = null

    // A hardware keyboard, as an emulator has, hides the on-screen one, whose rise the run times: for the run, the
    // device shows it anyway, and it gets its own setting back after. A device without one is left as it is.
    @Before
    fun showTheOnScreenKeyboard() {
        val resources = InstrumentationRegistry.getInstrumentation().context.resources
        if (resources.configuration.keyboard == Configuration.KEYBOARD_NOKEYS) return
        keyboardSetting = runShell("settings get secure $SHOW_IME").trim()
        runShell("settings put secure $SHOW_IME 1")
    }

    @After
    fun restoreTheKeyboardSetting() {
        val was = keyboardSetting ?: return
        if (was ==
            UNSET
        ) {
            runShell("settings delete secure $SHOW_IME")
        } else {
            runShell("settings put secure $SHOW_IME $was")
        }
    }

    private fun runShell(command: String): String =
        UiDevice.getInstance(InstrumentationRegistry.getInstrumentation()).executeShellCommand(command)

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
                killProcess()
                pressHome()
                startActivityAndWait()
                device.wait(Until.hasObject(By.res(TIMELINE)), TIMEOUT_MS)
            },
        ) {
            val timeline = find(TIMELINE)
            val rest = timeline.visibleBounds.bottom
            // Back through history while older rows load above, then down to the newest as new ones arrive.
            repeat(FLINGS) { timeline.fling(Direction.UP) }
            repeat(FLINGS) { timeline.fling(Direction.DOWN) }
            // The keyboard rises and the list shrinks with it; the list scrolls over it; then the keyboard goes.
            find(COMPOSER).click()
            timeline.waitForBottom { it < rest }
            timeline.fling(Direction.UP)
            timeline.fling(Direction.DOWN)
            device.pressBack()
            timeline.waitForBottom { it == rest }
            // The reply sheet opens over the composer, and closes.
            moveSheet()
            timeline.waitForBottom { it < rest }
            moveSheet()
            timeline.waitForBottom { it == rest }
        }

    private fun MacrobenchmarkScope.find(tag: String): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.res(tag)), TIMEOUT_MS)) {
            "a tagged part of the conversation is not on screen"
        }

    // moveSheet starts the app's launcher again: the running harness gets it as a new intent, which opens the reply
    // sheet if it is closed and closes it if it is open.
    private fun MacrobenchmarkScope.moveSheet() {
        device.executeShellCommand("am start -a ${Intent.ACTION_MAIN} -c ${Intent.CATEGORY_LAUNCHER} $target")
    }

    // waitForBottom waits until the list's bottom edge, which the keyboard and the reply sheet move, passes the test.
    private fun UiObject2.waitForBottom(test: (Int) -> Boolean) {
        val met = wait(Condition<UiObject2, Boolean> { test(it.visibleBounds.bottom) }, TIMEOUT_MS)
        check(met == true) { "the conversation's bottom edge did not move as the step expects" }
    }

    private companion object {
        const val SHOW_IME = "show_ime_with_hard_keyboard"

        // What settings get prints for a setting the device has never set.
        const val UNSET = "null"
        const val ITERATIONS = 5
        const val FLINGS = 4
        const val TIMEOUT_MS = 10_000L
    }
}
