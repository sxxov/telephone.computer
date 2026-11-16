package computer.telephone.corebinding

import androidx.test.platform.app.InstrumentationRegistry
import app.cash.turbine.test
import computer.telephone.coreclient.CoreAPIClient
import computer.telephone.coreclient.FakePlatformHost
import computer.telephone.coreclient.ObserveTimelineRequest
import computer.telephone.coreclient.Observed
import computer.telephone.coreclient.SendRequest
import computer.telephone.coreclient.StartRequest
import computer.telephone.coreclient.TimeZoneResponse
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
        FakePlatformHost().apply { onTimeZone = { TimeZoneResponse(name = ZoneId.systemDefault().id) } }
    private val core = CoreAPIClient(GoCoreTransport(host))
    private val dataDirectory =
        InstrumentationRegistry
            .getInstrumentation()
            .targetContext.filesDir.path

    @Test
    fun startsTheCoreAndReceivesTheFirstSnapshot() =
        runTest {
            core.start(StartRequest(dataDirectory = dataDirectory))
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
