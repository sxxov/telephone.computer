package computer.telephone.app

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import computer.telephone.core.client.BackgroundRequest
import computer.telephone.core.client.FakeLifecycleService
import computer.telephone.core.client.ProcessKind
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.Test
import java.io.IOException
import kotlin.test.assertEquals

// Process stands in for ProcessLifecycleOwner: a lifecycle the test moves, off the main thread.
private class Process : LifecycleOwner {
    override val lifecycle = LifecycleRegistry.createUnsafe(this)

    fun moveTo(state: Lifecycle.State) {
        lifecycle.currentState = state
    }
}

// Core stands in for the core behind the transport. It records each call inside the call, before any suspension, as
// GoCoreTransport reaches core.call, so handed holds the order of hand-off; and it holds each answer until the test
// gives it.
private class Core {
    private val handed = mutableListOf<String>()
    val backgrounds = mutableListOf<BackgroundRequest>()
    private val unanswered = mutableListOf<Pair<String, CompletableDeferred<Unit>>>()

    val service =
        FakeLifecycleService().apply {
            onStart = { hold("start") }
            onForeground = { hold("foreground") }
            onBackground = { request ->
                backgrounds += request
                hold("background")
            }
            onNetworkChanged = { request -> hold(if (request.online) "online" else "offline") }
        }

    private suspend fun hold(call: String) {
        handed += call
        val answer = CompletableDeferred<Unit>()
        unanswered += call to answer
        answer.await()
    }

    // answer lets the oldest unanswered call of that name answer.
    fun answer(call: String) {
        unanswered.removeAt(unanswered.indexOfFirst { it.first == call }).second.complete(Unit)
    }

    // takeHanded is every call handed over since the last take, in order.
    fun takeHanded(): List<String> = handed.toList().also { handed.clear() }
}

// Rig is LifecycleCalls over Core, observing Process, which starts in CREATED, as the process does.
private class Rig(
    scope: CoroutineScope,
) {
    val core = Core()
    val calls = LifecycleCalls(core.service, scope)
    val process = Process().apply { moveTo(Lifecycle.State.CREATED) }

    init {
        process.lifecycle.addObserver(calls)
    }
}

// startRig makes a Rig whose Start has answered, with nothing else handed over.
@OptIn(ExperimentalCoroutinesApi::class)
private fun TestScope.startRig(): Rig {
    val rig = Rig(backgroundScope)
    backgroundScope.launch { rig.calls.start(StartRequest(process = ProcessKind.APP)) }
    runCurrent()
    rig.core.answer("start")
    runCurrent()
    assertEquals(listOf("start"), rig.core.takeHanded())
    return rig
}

@OptIn(ExperimentalCoroutinesApi::class)
class LifecycleCallsTest {
    @Test
    fun callsReachTheCoreInEventOrderEachAfterThePreviousAnswer() =
        runTest {
            val rig = startRig()
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.calls.reportNetwork(1)
            rig.process.moveTo(Lifecycle.State.CREATED)
            rig.calls.reportNetwork(null)
            rig.calls.reportNetwork(2)
            runCurrent()
            assertEquals(listOf("foreground"), rig.core.takeHanded())
            rig.core.answer("foreground")
            runCurrent()
            assertEquals(listOf("background"), rig.core.takeHanded())
            rig.core.answer("background")
            runCurrent()
            assertEquals(listOf("offline"), rig.core.takeHanded())
            rig.core.answer("offline")
            runCurrent()
            assertEquals(listOf("online"), rig.core.takeHanded())
        }

    @Test
    fun foregroundGoesAtOnceAndDropsABackgroundNotYetHandedOver() =
        runTest {
            val rig = startRig()
            rig.calls.reportNetwork(null)
            runCurrent()
            assertEquals(listOf("offline"), rig.core.takeHanded())
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.core.answer("foreground")
            rig.process.moveTo(Lifecycle.State.CREATED)
            rig.process.moveTo(Lifecycle.State.STARTED)
            runCurrent()
            assertEquals(listOf("foreground", "foreground"), rig.core.takeHanded())
            rig.core.answer("offline")
            runCurrent()
            assertEquals(emptyList(), rig.core.takeHanded())
        }

    // The core lets calls race for its turn and ends only those sent before a Foreground, so a Background handed over
    // while a Foreground runs could take the turn first and leave the core connected with the app off screen.
    @Test
    fun aCallQueuedAfterAForegroundWaitsForItsAnswer() =
        runTest {
            val rig = startRig()
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.process.moveTo(Lifecycle.State.CREATED)
            rig.calls.reportNetwork(null)
            runCurrent()
            assertEquals(listOf("foreground"), rig.core.takeHanded())
            rig.core.answer("foreground")
            runCurrent()
            assertEquals(listOf("background"), rig.core.takeHanded())
        }

    // The previous call's answer lets the queued Background go, and a Foreground arrives in the event that follows the
    // answer. Were there a suspension between taking the Background off the line and handing it over, the Foreground
    // would run inside it, find nothing to drop, and the Background would reach the core after it.
    @Test
    fun foregroundFindsNoBackgroundTakenOffTheLineAndNotHandedOver() =
        runTest {
            val rig = startRig()
            rig.calls.reportNetwork(null)
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.process.moveTo(Lifecycle.State.CREATED)
            runCurrent()
            assertEquals(listOf("offline", "foreground"), rig.core.takeHanded())
            rig.core.answer("foreground")
            runCurrent()
            rig.core.answer("offline")
            backgroundScope.launch { rig.process.moveTo(Lifecycle.State.STARTED) }
            runCurrent()
            val order = rig.core.takeHanded()
            assertEquals("foreground", order.last(), "a Background reached the core after the Foreground: $order")
        }

    @Test
    fun everythingWaitsForStartsAnswer() =
        runTest {
            val rig = Rig(backgroundScope)
            backgroundScope.launch { rig.calls.start(StartRequest(process = ProcessKind.APP)) }
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.process.moveTo(Lifecycle.State.CREATED)
            rig.calls.reportNetwork(null)
            runCurrent()
            assertEquals(listOf("start"), rig.core.takeHanded())
            rig.core.answer("start")
            runCurrent()
            assertEquals(listOf("foreground"), rig.core.takeHanded())
            rig.core.answer("foreground")
            runCurrent()
            assertEquals(listOf("background"), rig.core.takeHanded())
            rig.core.answer("background")
            runCurrent()
            assertEquals(listOf("offline"), rig.core.takeHanded())
        }

    @Test
    fun foregroundBeforeStartAnswersDropsTheBackgroundBeforeIt() =
        runTest {
            val rig = Rig(backgroundScope)
            backgroundScope.launch { rig.calls.start(StartRequest(process = ProcessKind.APP)) }
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.process.moveTo(Lifecycle.State.CREATED)
            rig.process.moveTo(Lifecycle.State.STARTED)
            runCurrent()
            rig.core.answer("start")
            runCurrent()
            assertEquals(listOf("start", "foreground"), rig.core.takeHanded())
        }

    @Test
    fun nothingFollowsAFailedStart() =
        runTest {
            val rig = Rig(backgroundScope)
            rig.core.service.onStart = { throw IOException("start: the network bridge could not start") }
            backgroundScope.launch { runCatching { rig.calls.start(StartRequest(process = ProcessKind.APP)) } }
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.process.moveTo(Lifecycle.State.CREATED)
            rig.calls.reportNetwork(null)
            runCurrent()
            assertEquals(emptyList(), rig.core.takeHanded())
        }

    @Test
    fun onStopsBackgroundCarriesNoDeadline() =
        runTest {
            val rig = startRig()
            rig.process.moveTo(Lifecycle.State.STARTED)
            rig.core.answer("foreground")
            rig.process.moveTo(Lifecycle.State.CREATED)
            runCurrent()
            assertEquals(listOf(BackgroundRequest(deadline = null)), rig.core.backgrounds)
        }

    @Test
    fun networkChangedGoesOnlyOnAChangeAndTheFirstReportOnlyIfOffline() =
        runTest {
            val online = startRig()
            online.calls.reportNetwork(1)
            online.calls.reportNetwork(1)
            runCurrent()
            assertEquals(emptyList(), online.core.takeHanded())
            online.calls.reportNetwork(2)
            runCurrent()
            assertEquals(listOf("online"), online.core.takeHanded())
            online.core.answer("online")
            online.calls.reportNetwork(null)
            runCurrent()
            online.core.answer("offline")
            online.calls.reportNetwork(null)
            online.calls.reportNetwork(2)
            runCurrent()
            assertEquals(listOf("offline", "online"), online.core.takeHanded())

            val offline = startRig()
            offline.calls.reportNetwork(null)
            runCurrent()
            assertEquals(listOf("offline"), offline.core.takeHanded())
        }
}
