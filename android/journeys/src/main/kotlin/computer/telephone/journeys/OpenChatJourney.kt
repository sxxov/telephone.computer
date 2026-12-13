package computer.telephone.journeys

import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import computer.telephone.feature.conversation.TIMELINE
import org.junit.Assert.assertTrue
import org.junit.Test

// A person opens the app on a fresh install that holds the fake inbox, signs in, and finds Chats listing its chats.
// A tap opens a chat's conversation; system Back returns to Chats; another chat opens, and the edge back gesture,
// dragged from the screen's left edge, returns to Chats again. Each step waits for the screen it leads to and checks
// the one it left is gone.
class OpenChatJourney {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)

    // The app's package, which the journeys' task passes, since this module's own build cannot name the installed
    // app's id: -e app <package>.
    private val app = checkNotNull(InstrumentationRegistry.getArguments().getString("app")) { "pass -e app <package>" }

    @Test
    fun chatsOpensAChatAndBothBackAndTheEdgeGestureReturn() {
        launchApp()
        find(By.text(SIGN_IN_AS_DEV)).click()
        val chats = By.text(CHATS)
        find(chats)
        for (title in SEEDED) find(By.text(title))

        find(By.text(FAMILY)).click()
        find(timeline)
        find(By.text(FAMILY_LINE))
        assertGone(chats)

        device.pressBack()
        find(chats)
        assertGone(timeline)

        find(By.text(AISYAH)).click()
        find(timeline)
        find(By.text(AISYAH_LINE))
        assertGone(chats)

        swipeFromTheLeftEdge()
        find(chats)
        assertGone(timeline)
    }

    private val timeline = By.res(TIMELINE)

    private fun launchApp() {
        val context = instrumentation.context
        val intent =
            checkNotNull(context.packageManager.getLaunchIntentForPackage(app)) { "the app is not installed" }
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        context.startActivity(intent)
        device.wait(Until.hasObject(By.pkg(app).depth(0)), WAIT_MS)
    }

    private fun find(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), WAIT_MS)) { "nothing on screen matches the selector" }

    private fun assertGone(selector: BySelector) =
        assertTrue("$selector is still on screen", device.wait(Until.gone(selector), WAIT_MS))

    // The system's back gesture starts at the screen's very edge, and a slow drag, not a fling, carries the predictive
    // back preview to its end. It ends past the screen's middle, where the gesture commits.
    private fun swipeFromTheLeftEdge() {
        val y = device.displayHeight / 2
        device.swipe(0, y, (device.displayWidth * EDGE_SWIPE_END).toInt(), y, EDGE_SWIPE_STEPS)
    }

    private companion object {
        const val WAIT_MS = 20_000L

        // At UiAutomator's 5 ms a step, a drag of a second: a person's pace, which the gesture never reads as a fling.
        const val EDGE_SWIPE_STEPS = 200
        const val EDGE_SWIPE_END = 0.75

        // What the app's controls say, as a person reads them, and the fake inbox's chats (tools/cmd/inbox), with a
        // line from each of the two the journey opens.
        const val SIGN_IN_AS_DEV = "Sign in as dev"
        const val CHATS = "Chats"
        const val FAMILY = "Family"
        const val FAMILY_LINE = "Who is coming on Sunday?"
        const val AISYAH = "Aisyah"
        const val AISYAH_LINE = "Yes! 7:30 at the usual place"
        val SEEDED = listOf(AISYAH, FAMILY, "Ben", "Book club", "Chen", "Dara")
    }
}
