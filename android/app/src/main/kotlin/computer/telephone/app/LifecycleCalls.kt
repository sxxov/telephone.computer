package computer.telephone.app

import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import computer.telephone.core.client.BackgroundRequest
import computer.telephone.core.client.LifecycleService
import computer.telephone.core.client.NetworkChangedRequest
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

// LifecycleCalls is the only code in the app that makes a lifecycle call: it turns the process's events into the core's
// calls, in the order the events happened. ProcessLifecycleOwner's ON_START is Foreground and its ON_STOP is
// Background; the default network's reports are NetworkChanged. The core orders the calls by when the transport
// receives them, so the order of hand-off is what this keeps.
//
// Every method runs on the main thread, where the OS delivers the events, so nothing here is locked. Each call is
// launched undispatched: the generated client and GoCoreTransport switch no dispatcher and reach the core before their
// first suspension, so a check made here and the core's receipt of the call it allows run in one stretch, with no
// event between them. Once started, the core answers every one of these calls without an error, so a failure means a
// core and an app built from different schemas, and it ends the process as any unhandled failure does.
class LifecycleCalls(
    private val lifecycle: LifecycleService,
    private val scope: CoroutineScope,
) : DefaultLifecycleObserver {
    // The calls that wait for the previous call's answer, oldest first. Foreground never joins it.
    private val waiting = ArrayDeque<WaitingCall>()

    // Set once Start has answered; until then every call waits, since the core fails each one before it.
    private var started = false

    // Set when the process came to the foreground before Start answered, so Foreground is the first call after it.
    private var foregroundDue = false

    // Set while a call from the waiting line has been handed over and has not answered.
    private var answering = false

    // How many calls sent at once have been handed over and have not answered. The core lets calls race for its turn,
    // and it ends only the calls sent before a Foreground, so a call sent after one must wait for its answer.
    private var unansweredAtOnce = 0

    private var networkReported = false
    private var reportedNetwork: Long? = null

    // start starts the core, the process's first lifecycle call, and then sends what the process's events asked for
    // while it ran. It throws the core's failure, after which nothing is ever sent.
    suspend fun start(request: StartRequest) {
        lifecycle.start(request)
        started = true
        if (foregroundDue) {
            foregroundDue = false
            handOverAtOnce { foreground() }
        }
        handOverNext()
    }

    override fun onStart(owner: LifecycleOwner) {
        sendForeground()
    }

    // ON_STOP's Background carries no deadline: Android states none, and the core bounds the call itself, so a return
    // inside that bound keeps the connections and a later one reconnects.
    override fun onStop(owner: LifecycleOwner) {
        waiting.addLast(WaitingCall.Background)
        handOverNext()
    }

    // reportNetwork takes the default network's state: its handle, or null when there is none. The core resets every
    // connection on each online report, and Android reports the network in use as soon as the app listens, so only a
    // change goes, and the first report only if it says offline.
    fun reportNetwork(network: Long?) {
        val first = !networkReported
        if (!first && network == reportedNetwork) return
        networkReported = true
        reportedNetwork = network
        if (first && network != null) return
        waiting.addLast(WaitingCall.NetworkChanged(online = network != null))
        handOverNext()
    }

    // sendForeground drops every Background not yet handed over, since one handed over after this Foreground would
    // disconnect a visible app, then sends Foreground past whatever call is waiting for its answer.
    private fun sendForeground() {
        waiting.removeAll { it == WaitingCall.Background }
        if (!started) {
            foregroundDue = true
            return
        }
        handOverAtOnce { foreground() }
    }

    // handOverAtOnce hands a call to the transport now, waiting for no other call's answer, and holds the waiting line
    // until it answers. It is the one path for a call that ends what runs, so it takes the call instead of naming
    // Foreground.
    private fun handOverAtOnce(call: suspend LifecycleService.() -> Unit) {
        unansweredAtOnce++
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            lifecycle.call()
            unansweredAtOnce--
            handOverNext()
        }
    }

    // handOverNext hands the oldest waiting call to the transport once Start has answered and no handed-over call is
    // waiting for its answer. Taking the call off the line and the core's receipt of it happen with no suspension
    // between, so a Foreground cannot arrive after the one and before the other.
    private fun handOverNext() {
        if (!started || answering || unansweredAtOnce > 0) return
        val next = waiting.removeFirstOrNull() ?: return
        answering = true
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            next.sendTo(lifecycle)
            answering = false
            handOverNext()
        }
    }
}

// WaitingCall is a lifecycle call that waits for the previous call's answer before it goes.
private sealed interface WaitingCall {
    suspend fun sendTo(lifecycle: LifecycleService)

    data object Background : WaitingCall {
        override suspend fun sendTo(lifecycle: LifecycleService) = lifecycle.background(BackgroundRequest())
    }

    data class NetworkChanged(
        val online: Boolean,
    ) : WaitingCall {
        override suspend fun sendTo(lifecycle: LifecycleService) =
            lifecycle.networkChanged(NetworkChangedRequest(online = online))
    }
}
