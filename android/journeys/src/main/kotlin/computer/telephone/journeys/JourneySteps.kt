package computer.telephone.journeys

import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue

// JourneySteps are the steps every journey takes on the device: open the app, wait for what a selector matches, and
// wait for it to go. A failed wait fails the journey at the step that asked for it.
class JourneySteps {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    val device: UiDevice = UiDevice.getInstance(instrumentation)

    // The app's package, which the journeys' task passes, since this module's own build cannot name the installed
    // app's id: -e app <package>.
    private val app = checkNotNull(InstrumentationRegistry.getArguments().getString("app")) { "pass -e app <package>" }

    fun launchApp() {
        val context = instrumentation.context
        val intent =
            checkNotNull(context.packageManager.getLaunchIntentForPackage(app)) { "the app is not installed" }
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        context.startActivity(intent)
        device.wait(Until.hasObject(By.pkg(app).depth(0)), WAIT_MS)
    }

    fun find(
        selector: BySelector,
        waitMs: Long = WAIT_MS,
    ): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), waitMs)) { "nothing on screen matches the selector" }

    fun assertGone(selector: BySelector) =
        assertTrue("$selector is still on screen", device.wait(Until.gone(selector), WAIT_MS))

    private companion object {
        // How long a screen may take to appear, the first one's sign-in against the local server included.
        const val WAIT_MS = 20_000L
    }
}
