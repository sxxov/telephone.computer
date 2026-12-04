package computer.telephone.core.client

import computer.telephone.harness.golden.decodeHex
import computer.telephone.harness.golden.readGolden
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class DeepLinkTest {
    @Test
    fun routesRoundTripThroughDeepLinks() {
        val conversation = Route.Conversation(chatKey = "a b/c")
        assertEquals("/chats/a%20b%2Fc", conversation.deepLink)
        assertEquals(conversation, Route.fromDeepLink(conversation.deepLink))
        assertEquals(Route.Chats, Route.fromDeepLink("/chats"))
        assertNull(Route.fromDeepLink("/settings"))
        assertEquals(Route.Chats, Route.read(ProtoReader(encode(Route.Chats, Route))))
    }

    @Test
    fun deepLinkSegmentsEscapeAsTheGoldenSays() {
        for ((hex, escaped) in readGolden("deeplinks.txt")) {
            val segment = decodeHex(hex).decodeToString()
            assertEquals(escaped, DeepLink.escape(segment))
            assertEquals(listOf("x", segment), DeepLink.segments("/x/$escaped"))
        }
    }
}
