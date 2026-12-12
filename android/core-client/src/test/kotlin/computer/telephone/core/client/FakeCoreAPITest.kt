package computer.telephone.core.client

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class FakeCoreAPITest {
    @Test
    fun theFakeFailsUntilAFunctionIsSet() =
        runTest {
            val fake = FakeCoreAPI()
            assertFailsWith<CoreAPIException.Unimplemented> { fake.send(SendRequest()) }
            fake.onSend = { SendResponse.Queued(key = "k") }
            assertEquals(SendResponse.Queued(key = "k"), fake.send(SendRequest()))
        }

    @Test
    fun theLifecycleFakeFailsUntilAFunctionIsSet() =
        runTest {
            val fake = FakeLifecycleService()
            assertFailsWith<CoreAPIException.Unimplemented> { fake.start(StartRequest(process = ProcessKind.APP)) }
            fake.onForeground = {}
            fake.foreground()
        }
}
