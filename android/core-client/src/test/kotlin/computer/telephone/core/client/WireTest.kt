package computer.telephone.core.client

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
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The golden files in tools/codegen/testdata, which the Swift tests read too: lines of a name and its values. wire.txt
// holds the bytes the Go core encodes, as tools/codegen/dispatch_test.go checks; deeplinks.txt holds path segments, in
// UTF-8 hex, with their escaped form; diff.txt holds the core's diffs, as core/store/diff_test.go writes them. Gradle
// runs the tests in this module's folder.
private fun readLines(file: String) =
    File("../../tools/codegen/testdata/$file")
        .readLines()
        .map { it.split(' ') }

private fun readGolden(file: String) = readLines(file).map { it[0] to it[1] }

private val wireHex = readGolden("wire.txt").toMap()

// The bytes wire.txt names.
private fun readWire(name: String) = decodeHex(wireHex.getValue(name))

private fun decodeHex(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

private object Transport : CoreTransport {
    override suspend fun call(
        method: String,
        request: ByteArray,
    ): ByteArray {
        assertEquals("/core.v1.ChatService/Send", method)
        assertEquals("hi", SendRequest.read(ProtoReader(request)).text)
        return readWire("refused")
    }

    override fun subscribe(
        method: String,
        request: ByteArray,
    ): Flow<ByteArray> = flowOf(readWire("changes"))
}

class WireTest {
    @Test
    fun sendDecodesTheCoresAnswer() =
        runTest {
            val answer = CoreAPIClient(Transport).send(SendRequest(chatKey = "c", text = "hi"))
            assertEquals(SendResponse.Refused(SendRefusal.TOO_LONG), answer)
            assertContentEquals(readWire("refused"), encode(SendResponse.Refused(SendRefusal.TOO_LONG), SendResponse))
        }

    // The golden's update inserts "a" after "b", then removes "b": only applied in order does it leave just "a".
    @Test
    fun observedChangesApplyInOrder() =
        runTest {
            val start =
                listOf(
                    TimelineRow(
                        key = "b",
                        sentAt = Instant.now(),
                        status = MessageStatus.READ,
                        quote = TimelineRow.Quote.Empty,
                        memory = MemoryMark.NONE,
                        run = RunPosition.ALONE,
                        summary = MessageSummary(mediaKind = MediaKind.NONE),
                    ),
                )
            val a =
                TimelineRow(
                    key = "a",
                    senderName = "A",
                    fromMe = true,
                    sentAt = Instant.ofEpochSecond(1234, 5),
                    status = MessageStatus.SENT,
                    quote = TimelineRow.Quote.Empty,
                    memory = MemoryMark.NONE,
                    run = RunPosition.ALONE,
                    summary = MessageSummary(fromMe = true, mediaKind = MediaKind.NONE),
                )
            CoreAPIClient(Transport).observeTimeline(ObserveTimelineRequest(chatKey = "c")).test {
                assertEquals(listOf(a), awaitItem().applyTo(start))
                awaitComplete()
            }
        }

    // Each of the core's diffs in the golden, applied to the rows before, gives the rows after: the core's Diff is held
    // to this applyTo, the one the screens use.
    @Test
    fun eachDiffOfTheCoreTurnsTheRowsBeforeIntoTheRowsAfter() {
        fun decodeResponse(hex: String) = ObserveTimelineResponse.read(ProtoReader(decodeHex(hex)))
        val cases = readLines("diff.txt")
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val (before, update, after) = case.drop(1).map(::decodeResponse)
            assertEquals(after.rows, observed(update).applyTo(before.rows), case[0])
        }
    }

    // The golden's stream is two messages after their lengths, as Go's protodelim writes them: the changes update, then
    // the time zone answer. A stream cut short of its last length fails.
    @Test
    fun aDelimitedStreamSplitsIntoItsMessages() {
        val stream = readWire("delimited")
        val messages = delimited(stream)
        assertEquals(2, messages.size)
        assertContentEquals(readWire("changes"), messages[0])
        assertContentEquals(readWire("time_zone"), messages[1])
        assertFailsWith<CoreAPIException.Malformed> { delimited(stream.copyOf(stream.size - 1)) }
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
                SendResponse.read(ProtoReader(readWire("refused_no_reason")))
            }
        assertEquals("missing core.v1.SendResponse.Refused.reason", missing.message)
        assertFailsWith<CoreAPIException.Malformed> {
            SendResponse.read(
                ProtoReader(readWire("refused_unknown_reason")),
            )
        }
        assertFailsWith<CoreAPIException.Malformed> { SendResponse.read(ProtoReader(ByteArray(0))) }
    }

    // An optional message the core leaves out decodes as null and writes nothing.
    @Test
    fun aChatWithNoActivityDecodesWithNoTime() {
        val row = InboxRow.read(ProtoReader(readWire("inbox_row_no_activity")))
        assertNull(row.lastActivityAt)
        assertEquals("a", row.key)
        assertContentEquals(readWire("inbox_row_no_activity"), encode(row, InboxRow))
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
        for ((hex, escaped) in readGolden("deeplinks.txt")) {
            val segment = decodeHex(hex).decodeToString()
            assertEquals(escaped, DeepLink.escape(segment))
            assertEquals(listOf("x", segment), DeepLink.segments("/x/$escaped"))
        }
    }

    // The app answers the core's calls through the generated dispatcher: it decodes the core's request, calls the host
    // and encodes its answer as the Go client decodes it. A method it does not know fails, as does an unset function.
    @Test
    fun thePlatformHostAnswersTheCoresCalls() {
        val host = FakePlatformHost()
        host.onReadSecret = {
            assertEquals(Secret.SESSION_TOKEN, it.secret)
            ReadSecretResponse.Found(value = "t")
        }
        host.onTimeZone = { TimeZoneResponse(name = "UTC") }
        host.onWriteSecret = {}
        val method = "/core.v1.PlatformHostService/"
        assertContentEquals(readWire("secret_found"), host.answer(method + "ReadSecret", readWire("secret_request")))
        host.onReadSecret = { ReadSecretResponse.Missing }
        assertContentEquals(readWire("secret_missing"), host.answer(method + "ReadSecret", readWire("secret_request")))
        assertContentEquals(readWire("time_zone"), host.answer(method + "TimeZone", ByteArray(0)))
        assertContentEquals(ByteArray(0), host.answer(method + "WriteSecret", readWire("secret_request")))
        val unknown = assertFailsWith<CoreAPIException.Malformed> { host.answer(method + "Nope", ByteArray(0)) }
        assertEquals("unknown method ${method}Nope", unknown.message)
        assertFailsWith<CoreAPIException.Unimplemented> {
            host.answer(
                method + "DeleteSecret",
                readWire("secret_request"),
            )
        }
    }

    // Only a field declared NONE prints. A secret such as the session token, raw content or a key reads [redacted] in
    // toString and interpolation, in its own message and in one that holds it.
    @Test
    fun onlyFieldsDeclaredNonePrint() {
        val sentinel = "sentinel-6f1c"
        val session = "session-sentinel-2b8e"
        val key = "key-sentinel-91d"
        val login =
            SubmitLoginStepRequest(
                loginKey = key,
                stepKey = "s",
                inputs = listOf(LoginInput(id = "code", value = sentinel)),
            )
        val printed =
            listOf(
                WriteSecretRequest(secret = Secret.SESSION_TOKEN, value = session).toString(),
                "$login",
                "${ReadSecretResponse.Found(value = session)}",
                SendRequest(chatKey = key, text = sentinel).toString(),
                "${Route.Conversation(chatKey = key)}",
            )
        for (text in printed) {
            assertFalse(listOf(sentinel, session, key).any { it in text }, text)
            assertTrue("[redacted]" in text, text)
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
