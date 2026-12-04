package computer.telephone.core.client

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RedactionTest {
    // Only a field declared NONE prints. A secret such as the session token, raw content or a key reads [redacted] in
    // toString and interpolation, in its own message and in one that holds it.
    @Test
    fun onlyFieldsDeclaredNonePrint() {
        val sentinel = "sentinel-6f1c"
        val session = "session-sentinel-2b8e"
        val key = "key-sentinel-91d"
        val step =
            SubmitLinkStepRequest(
                linkKey = key,
                stepKey = "s",
                inputs = listOf(LinkInput(id = "code", value = sentinel)),
            )
        val printed =
            listOf(
                WriteSecretRequest(secret = Secret.SESSION_TOKEN, value = session).toString(),
                "$step",
                "${ReadSecretResponse.Found(value = session)}",
                SendRequest(chatKey = key, text = sentinel).toString(),
                "${Route.Conversation(chatKey = key)}",
            )
        for (text in printed) {
            assertFalse(listOf(sentinel, session, key).any { it in text }, text)
            assertTrue("[redacted]" in text, text)
        }
    }
}
