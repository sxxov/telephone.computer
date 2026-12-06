package computer.telephone.app

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.FakeLifecycleService
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.CompletableDeferred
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

// Process stands in for ProcessLifecycleOwner: a lifecycle the test moves, off the main thread.
private class Process : LifecycleOwner {
    override val lifecycle = LifecycleRegistry.createUnsafe(this)

    fun moveTo(state: Lifecycle.State) {
        lifecycle.currentState = state
    }
}

// Calls records what reached the lifecycle service, in order.
private class Calls(
    startAnswer: CompletableDeferred<Unit> = CompletableDeferred(Unit),
) {
    val names = mutableListOf<String>()
    val starts = mutableListOf<StartRequest>()
    val service =
        FakeLifecycleService().apply {
            onStart = { request ->
                names += "start"
                starts += request
                startAnswer.await()
            }
            onForeground = { names += "foreground" }
        }
}

@OptIn(ExperimentalCoroutinesApi::class)
class CoreStartTest {
    @TempDir
    lateinit var directory: File

    @Test
    fun startMakesTheDataDirectoryAndPassesItAndTheServer() =
        runTest {
            val calls = Calls()
            val core = FakeCoreAPI()
            val start = CoreStart(calls.service, core, Process().lifecycle)
            val data = File(directory, "no_backup/core")
            backgroundScope.launch { start.start(data, SERVER) }
            runCurrent()
            assertTrue(data.isDirectory)
            assertEquals(listOf(StartRequest(dataDirectory = data.path, serverUrl = SERVER)), calls.starts)
            assertSame(core, assertIs<CoreState.Started>(start.state.value).core)
        }

    @Test
    fun noScreenGetsTheCoreAndNoForegroundIsSentBeforeStartAnswers() =
        runTest {
            val answer = CompletableDeferred<Unit>()
            val calls = Calls(answer)
            val process = Process().apply { moveTo(Lifecycle.State.STARTED) }
            val start = CoreStart(calls.service, FakeCoreAPI(), process.lifecycle)
            backgroundScope.launch { start.start(directory, SERVER) }
            runCurrent()
            assertEquals(CoreState.Starting, start.state.value)
            assertEquals(listOf("start"), calls.names)
            answer.complete(Unit)
            runCurrent()
            assertIs<CoreState.Started>(start.state.value)
            assertEquals(listOf("start", "foreground"), calls.names)
        }

    @Test
    fun foregroundWaitsForTheProcesssFirstStartAndIsSentOnce() =
        runTest {
            val calls = Calls()
            val process = Process().apply { moveTo(Lifecycle.State.CREATED) }
            val start = CoreStart(calls.service, FakeCoreAPI(), process.lifecycle)
            backgroundScope.launch { start.start(directory, SERVER) }
            runCurrent()
            assertEquals(listOf("start"), calls.names)
            process.moveTo(Lifecycle.State.STARTED)
            runCurrent()
            process.moveTo(Lifecycle.State.CREATED)
            process.moveTo(Lifecycle.State.RESUMED)
            runCurrent()
            assertEquals(listOf("start", "foreground"), calls.names)
        }

    @Test
    fun aFailedStartIsFinalAndSendsNoForeground() =
        runTest {
            val calls = Calls()
            calls.service.onStart = { throw IOException("start: the network bridge could not start") }
            val process = Process().apply { moveTo(Lifecycle.State.STARTED) }
            val start = CoreStart(calls.service, FakeCoreAPI(), process.lifecycle)
            start.start(directory, SERVER)
            assertEquals(
                "start: the network bridge could not start",
                assertIs<CoreState.Failed>(start.state.value).reason,
            )
            assertEquals(emptyList(), calls.names)
        }

    @Test
    fun aDataDirectoryThatCannotBeMadeFailsWithoutStarting() =
        runTest {
            val calls = Calls()
            val file = File(directory, "file").apply { writeText("") }
            val start = CoreStart(calls.service, FakeCoreAPI(), Process().lifecycle)
            start.start(File(file, "core"), SERVER)
            assertIs<CoreState.Failed>(start.state.value)
            assertEquals(emptyList(), calls.names)
        }
}
