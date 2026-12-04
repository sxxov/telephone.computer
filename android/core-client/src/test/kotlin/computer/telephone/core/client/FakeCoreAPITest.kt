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
            assertFailsWith<CoreAPIException.Unimplemented> { fake.start(StartRequest()) }
            fake.onSend = { SendResponse.Queued(key = "k") }
            assertEquals(SendResponse.Queued(key = "k"), fake.send(SendRequest()))
        }
}
