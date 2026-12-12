package computer.telephone.core.binding

import androidx.test.platform.app.InstrumentationRegistry
import app.cash.turbine.test
import computer.telephone.core.client.CoreAPIClient
import computer.telephone.core.client.FakePlatformHost
import computer.telephone.core.client.LifecycleServiceClient
import computer.telephone.core.client.ObserveTimelineRequest
import computer.telephone.core.client.Observed
import computer.telephone.core.client.ProcessKind
import computer.telephone.core.client.ReadTimeZoneResponse
import computer.telephone.core.client.SendRequest
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

// These run the real Go core, bound into core.aar, on a device: the seam gomobile adds. AndroidJUnitRunner runs
// JUnit 4.
class GoCoreTransportTest {
    // The host names the device's time zone, as the app does: the core reads it each time a timeline opens.
    private val host =
        FakePlatformHost().apply { onReadTimeZone = { ReadTimeZoneResponse(name = ZoneId.systemDefault().id) } }
    private val transport = GoCoreTransport(host)
    private val core = CoreAPIClient(transport)
    private val lifecycle = LifecycleServiceClient(transport)
    private val dataDirectory =
        InstrumentationRegistry
            .getInstrumentation()
            .targetContext.filesDir.path

    @Test
    fun startsTheCoreAndReceivesTheFirstSnapshot() =
        runTest {
            lifecycle.start(StartRequest(process = ProcessKind.APP, dataDirectory = dataDirectory))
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
