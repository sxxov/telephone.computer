package computer.telephone.app

import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.FakeLifecycleService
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
    fun startMakesTheDataDirectoryAndPassesItAndTheServer() =
        runTest {
            val starts = Starts(backgroundScope)
            val core = FakeCoreAPI()
            val start = CoreStart(starts.calls, core)
            val data = File(directory, "no_backup/core")
            backgroundScope.launch { start.start(data, SERVER) }
            runCurrent()
            assertTrue(data.isDirectory)
            assertEquals(listOf(StartRequest(dataDirectory = data.path, serverUrl = SERVER)), starts.requests)
            assertSame(core, assertIs<CoreState.Started>(start.state.value).core)
        }

    @Test
    fun noScreenGetsTheCoreBeforeStartAnswers() =
        runTest {
            val answer = CompletableDeferred<Unit>()
            val starts = Starts(backgroundScope, answer)
            val start = CoreStart(starts.calls, FakeCoreAPI())
            backgroundScope.launch { start.start(directory, SERVER) }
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
            start.start(directory, SERVER)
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
            start.start(File(file, "core"), SERVER)
            assertIs<CoreState.Failed>(start.state.value)
            assertEquals(emptyList(), starts.requests)
        }
}
