package computer.telephone.journeys

import androidx.test.uiautomator.By
import org.junit.Test

// A person opens the app on a fresh install with no chat app linked, signs in, and finds Chats empty, offering to link
// one. The offer opens the networks the build can link; WhatsApp opens its first step, which asks for a phone number.
// System Back leaves that step, which cancels the link, and Back again returns to the empty Chats. Each step waits for
// the screen it leads to and checks the one it left is gone.
class LinkJourney {
    private val steps = JourneySteps()

    @Test
    fun emptyChatsOpensWhatsAppsFirstStepAndBackReturns() =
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
            find(By.text(LINK_A_CHAT_APP))
            assertGone(networks)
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
    }
}
