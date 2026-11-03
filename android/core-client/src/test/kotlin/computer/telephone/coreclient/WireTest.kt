package computer.telephone.coreclient

import app.cash.turbine.test
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import java.io.File
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

// The golden files in tools/codegen/testdata, which the Swift tests read too: lines of a name and a value. wire.txt
// holds the bytes the Go core encodes, as tools/codegen/dispatch_test.go checks; deeplinks.txt holds path segments, in
// UTF-8 hex, with their escaped form. Gradle runs the tests in this module's folder.
private fun golden(file: String) =
    File("../../tools/codegen/testdata/$file")
        .readLines()
        .map { it.substringBefore(' ') to it.substringAfter(' ') }

private val wireHex = golden("wire.txt").toMap()

// The bytes wire.txt names.
private fun wire(name: String) = bytes(wireHex.getValue(name))

private fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

private object Transport : CoreTransport {
    override suspend fun call(
        method: String,
        request: ByteArray,
    ): ByteArray {
        assertEquals("/core.v1.ChatService/Send", method)
        assertEquals("hi", SendRequest.read(ProtoReader(request)).text)
        return wire("refused")
    }

    override fun subscribe(
        method: String,
        request: ByteArray,
    ): Flow<ByteArray> = flowOf(wire("changes"))
}

class WireTest {
    @Test
    fun sendDecodesTheCoresAnswer() =
        runTest {
            val answer = CoreAPIClient(Transport).send(SendRequest(chatKey = "c", text = "hi"))
            assertEquals(SendResponse.Refused(SendRefusal.TOO_LONG), answer)
            assertContentEquals(wire("refused"), encode(SendResponse.Refused(SendRefusal.TOO_LONG), SendResponse))
        }

    @Test
    fun observedChangesApplyInOrder() =
        runTest {
            val start = listOf(TimelineRow(key = "b", sentAt = Instant.now(), status = MessageStatus.READ))
            val a =
                TimelineRow(
                    key = "a",
                    senderName = "A",
                    fromMe = true,
                    sentAt = Instant.ofEpochSecond(1234, 5),
                    status = MessageStatus.SENT,
                )
            CoreAPIClient(Transport).observeTimeline(ObserveTimelineRequest(chatKey = "c")).test {
                assertEquals(listOf(a), awaitItem().applyTo(start))
                awaitComplete()
            }
        }

    @Test
    fun aChangeOutsideTheRowsFailsDecoding() {
        val response = ObserveTimelineResponse(changes = listOf(RowChange.Update(row = 0)))
        assertFailsWith<CoreAPIException.Malformed> { observed(response) }
    }

    @Test
    fun aMissingEnumOrCaseFailsDecoding() {
        val missing =
            assertFailsWith<CoreAPIException.Malformed> {
                SendResponse.read(ProtoReader(wire("refused_no_reason")))
            }
        assertEquals("missing core.v1.SendResponse.Refused.reason", missing.message)
        assertFailsWith<CoreAPIException.Malformed> { SendResponse.read(ProtoReader(wire("refused_unknown_reason"))) }
        assertFailsWith<CoreAPIException.Malformed> { SendResponse.read(ProtoReader(ByteArray(0))) }
    }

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
        for ((hex, escaped) in golden("deeplinks.txt")) {
            val segment = bytes(hex).decodeToString()
            assertEquals(escaped, DeepLink.escape(segment))
            assertEquals(listOf("x", segment), DeepLink.segments("/x/$escaped"))
        }
    }

    @Test
    fun theFakeFailsUntilAFunctionIsSet() =
        runTest {
            val fake = FakeCoreAPI()
            assertFailsWith<CoreAPIException.Unimplemented> { fake.start(StartRequest()) }
            fake.onSend = { SendResponse.Queued(key = "k") }
            assertEquals(SendResponse.Queued(key = "k"), fake.send(SendRequest()))
        }
}
