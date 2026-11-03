package computer.telephone.corebinding

import app.cash.turbine.test
import computer.telephone.coreclient.CoreAPIClient
import computer.telephone.coreclient.ObserveTimelineRequest
import computer.telephone.coreclient.Observed
import computer.telephone.coreclient.SendRequest
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// These run the real Go core, bound into core.aar, on a device: the seam gomobile adds. AndroidJUnitRunner runs JUnit 4.
class GoCoreTransportTest {
    private val core = CoreAPIClient(GoCoreTransport { method, _ -> error("no platform host method $method") })

    @Test
    fun startsTheCoreAndReceivesTheFirstSnapshot() =
        runTest {
            core.start()
            core.observeTimeline(ObserveTimelineRequest(chatKey = "c", limit = 50)).test {
                assertEquals(Observed.Snapshot(emptyList()), awaitItem())
                cancelAndIgnoreRemainingEvents()
            }
        }

    @Test
    fun aCoreErrorThrows() =
        runTest {
            val sent = runCatching { core.send(SendRequest(chatKey = "c", text = "hi")) }
            assertTrue("send returned $sent; want the core's error", sent.isFailure)
        }
}
