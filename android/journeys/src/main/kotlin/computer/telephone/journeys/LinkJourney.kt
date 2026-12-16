package computer.telephone.journeys

import androidx.test.uiautomator.By
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.regex.Pattern

// A person opens the app on a fresh install with no chat app linked, signs in, and finds Chats empty, offering to link
// one. The offer opens the networks the build can link; WhatsApp opens its first step, which asks for a phone number.
// System Back leaves that step, which cancels the link, and Back again returns to the empty Chats. Then the person
// links WhatsApp's replay account (proposal 0045), as a person links their own: they type the phone's number, read the
// code the app shows and type it on the phone, through its keypad. The app says the account is linked and its chats are
// on their way, and Chats then holds the case's chats. Each step waits for the screen it leads to and checks the one it
// left is gone.
class LinkJourney {
    private val steps = JourneySteps()
    private val keypad = Keypad()

    @Test
    fun emptyChatsOpensWhatsAppsFirstStepBackReturnsAndTheReplayAccountLinks() =
        with(steps) {
            launchApp()
            find(By.text(SIGN_IN_AS_DEV)).click()
            val chats = By.text(NO_CHATS)
            find(chats)

            find(By.text(LINK_A_CHAT_APP)).click()
            val networks = By.text(NETWORKS_TITLE)
            find(networks)
            assertGone(chats)

            find(By.text(WHATSAPP)).click()
            val step = By.text(WHATSAPP_TITLE)
            find(step)
            find(By.text(PHONE_NUMBER))
            assertGone(networks)

            device.pressBack()
            find(networks)
            assertGone(step)

            device.pressBack()
            find(chats)
            assertGone(networks)

            find(By.text(LINK_A_CHAT_APP)).click()
            find(By.text(WHATSAPP)).click()
            find(step)
            val number = keypad.askNumber()
            // The phone number's field is the one editable field that is not the dial code before it.
            find(By.clazz(EDIT_TEXT).hasDescendant(By.text(PHONE_NUMBER))).text = number
            find(By.text(NEXT)).click()

            find(By.text(CODE_TITLE), CODE_WAIT_MS)
            val code = find(By.desc(SPOKEN_CODE)).contentDescription.replace(" ", "")
            assertTrue("the phone refused the code", keypad.enterCode(code))

            find(By.text(LINKED), CODE_WAIT_MS)
            find(By.text(CHATS_ARRIVING))
            find(By.text(OPEN_CHATS)).click()
            for (title in listOf(number, CASE_CHAT)) {
                find(By.text(title), HISTORY_WAIT_MS)
            }
            assertGone(chats)
        }

    private companion object {
        // What the screens say, as a person reads them (android/feature/chats and android/feature/linking), and the
        // network the build lists, in its connector's words.
        const val SIGN_IN_AS_DEV = "Sign in as dev"
        const val NO_CHATS = "No chats yet"
        const val LINK_A_CHAT_APP = "Link a chat app"
        const val NETWORKS_TITLE = "Link a Chat App"
        const val WHATSAPP = "WhatsApp"
        const val WHATSAPP_TITLE = "Link WhatsApp"
        const val PHONE_NUMBER = "Phone number"
        const val NEXT = "Continue"
        const val CODE_TITLE = "Enter This Code"
        const val LINKED = "WhatsApp Linked"
        const val CHATS_ARRIVING = "Your chats start arriving in a moment."
        const val OPEN_CHATS = "Open my chats"
        const val EDIT_TEXT = "android.widget.EditText"

        // How the code reads aloud: WhatsApp's eight characters, one at a time (designsystem's PairingCode).
        val SPOKEN_CODE: Pattern = Pattern.compile("^[A-Z0-9]( [A-Z0-9]){7}$")

        // The pairing-history case's other dated chat, as Chats titles it; the account's own chat is titled with its
        // number.
        const val CASE_CHAT = "+63078709131"

        // How long asking for a code may take: the app connects to the replay account's servers first.
        const val CODE_WAIT_MS = 60_000L

        // How long the case's chats may take once linked: the phone serves each of its lines once the app has received
        // the one before, and the bridge backfills in batches.
        const val HISTORY_WAIT_MS = 180_000L
    }
}
