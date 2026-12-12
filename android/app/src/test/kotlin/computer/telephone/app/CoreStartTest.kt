package computer.telephone.app

import computer.telephone.core.client.DeviceDescription
import computer.telephone.core.client.DevicePlatform
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.FakeLifecycleService
import computer.telephone.core.client.ProcessKind
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertSame
import kotlin.test.assertTrue

private const val SERVER = "https://server.test"

// Starts records each Start that reached the lifecycle service, which answers when startAnswer completes.
private class Starts(
    scope: CoroutineScope,
    startAnswer: CompletableDeferred<Unit> = CompletableDeferred(Unit),
) {
    val requests = mutableListOf<StartRequest>()
    val service =
        FakeLifecycleService().apply {
            onStart = { request ->
                requests += request
                startAnswer.await()
            }
        }
    val calls = LifecycleCalls(service, scope)
}

@OptIn(ExperimentalCoroutinesApi::class)
class CoreStartTest {
    @TempDir
    lateinit var directory: File

    @Test
    fun startMakesTheDataDirectoryAndPassesItWithTheRestOfTheRequest() =
        runTest {
            val starts = Starts(backgroundScope)
            val core = FakeCoreAPI()
            val start = CoreStart(starts.calls, core)
            val data = File(directory, "no_backup/core")
            val device = DeviceDescription(platform = DevicePlatform.ANDROID, model = "Pixel 8")
            val request = StartRequest(process = ProcessKind.APP, serverUrl = SERVER, device = device)
            backgroundScope.launch { start.start(data, request) }
            runCurrent()
            assertTrue(data.isDirectory)
            assertEquals(
                listOf(request.copy(dataDirectory = data.path)),
                starts.requests,
            )
            assertSame(core, assertIs<CoreState.Started>(start.state.value).core)
        }

    @Test
    fun noScreenGetsTheCoreBeforeStartAnswers() =
        runTest {
            val answer = CompletableDeferred<Unit>()
            val starts = Starts(backgroundScope, answer)
            val start = CoreStart(starts.calls, FakeCoreAPI())
            val request = StartRequest(process = ProcessKind.APP, serverUrl = SERVER)
            backgroundScope.launch { start.start(directory, request) }
            runCurrent()
            assertEquals(CoreState.Starting, start.state.value)
            answer.complete(Unit)
            runCurrent()
            assertIs<CoreState.Started>(start.state.value)
        }

    @Test
    fun aFailedStartIsFinal() =
        runTest {
            val starts = Starts(backgroundScope)
            starts.service.onStart = { throw IOException("start: the network bridge could not start") }
            val start = CoreStart(starts.calls, FakeCoreAPI())
            start.start(directory, StartRequest(process = ProcessKind.APP, serverUrl = SERVER))
            assertEquals(
                "start: the network bridge could not start",
                assertIs<CoreState.Failed>(start.state.value).reason,
            )
        }

    @Test
    fun aDataDirectoryThatCannotBeMadeFailsWithoutStarting() =
        runTest {
            val starts = Starts(backgroundScope)
            val file = File(directory, "file").apply { writeText("") }
            val start = CoreStart(starts.calls, FakeCoreAPI())
            start.start(File(file, "core"), StartRequest(process = ProcessKind.APP, serverUrl = SERVER))
            assertIs<CoreState.Failed>(start.state.value)
            assertEquals(emptyList(), starts.requests)
        }
}
