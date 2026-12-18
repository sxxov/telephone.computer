package computer.telephone.core.client

import computer.telephone.harness.golden.readWire
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class PlatformHostTest {
    // The app answers the core's calls through the generated dispatcher: it decodes the core's request, calls the host
    // and encodes its answer as the Go client decodes it. A method it does not know fails, as does an unset function.
    @Test
    fun thePlatformHostAnswersTheCoresCalls() {
        val host = FakePlatformHost()
        host.onReadSecret = {
            assertEquals(Secret.SESSION_TOKEN, it.secret)
            ReadSecretResponse.Found(value = "t")
        }
        host.onReadTimeZone = { ReadTimeZoneResponse(name = "UTC") }
        host.onReadBackgroundDeadline = { ReadBackgroundDeadlineResponse(deadline = Instant.ofEpochSecond(1234)) }
        host.onWriteSecret = {}
        val method = "/core.v1.PlatformHostService/"
        val request = readWire("secret_request")
        assertContentEquals(readWire("secret_found"), host.answer(method + "ReadSecret", request))
        host.onReadSecret = { ReadSecretResponse.Missing }
        assertContentEquals(readWire("secret_missing"), host.answer(method + "ReadSecret", request))
        assertContentEquals(readWire("time_zone"), host.answer(method + "ReadTimeZone", ByteArray(0)))
        val backgroundDeadline = String(readWire("method_read_background_deadline"))
        assertContentEquals(readWire("background_deadline"), host.answer(backgroundDeadline, ByteArray(0)))
        host.onReadBackgroundDeadline = { ReadBackgroundDeadlineResponse() }
        assertContentEquals(ByteArray(0), host.answer(backgroundDeadline, ByteArray(0)))
        assertContentEquals(ByteArray(0), host.answer(method + "WriteSecret", request))
        val unknown = assertFailsWith<CoreAPIException.Malformed> { host.answer(method + "Nope", ByteArray(0)) }
        assertEquals("unknown method ${method}Nope", unknown.message)
        assertFailsWith<CoreAPIException.Unimplemented> { host.answer(method + "DeleteSecret", request) }
    }
}
