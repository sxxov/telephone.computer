package computer.telephone.app

import computer.telephone.core.client.DevicePlatform
import computer.telephone.core.client.ProcessKind
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class BuildConfigurationTest {
    @Test
    fun startCarriesTheAppsProcessTheDeviceTheBuildsClientIdAndTheDevKey() {
        val request = makeStartRequest("https://server.test", "Pixel 8", "web-client", "dev-key")
        assertEquals("https://server.test", request.serverUrl)
        assertEquals(DevicePlatform.ANDROID, request.device?.platform)
        assertEquals("Pixel 8", request.device?.model)
        assertEquals("web-client", request.identity?.googleWebClientId)
        assertEquals("dev-key", request.devSignInKey)
        assertEquals(ProcessKind.APP, request.process)
    }

    @Test
    fun theDevButtonIsOfferedOnlyWithTheDevKey() {
        assertTrue(makeSignInOffer("web-client", "dev-key", "", "").devAvailable)
        assertFalse(makeSignInOffer("web-client", "", "", "").devAvailable)
    }
}
