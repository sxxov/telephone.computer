package computer.telephone.app

import androidx.lifecycle.Lifecycle
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.LifecycleService
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import java.io.File

// CoreState is where the process's one core is, which the app's root draws: the launch window's colour while Start
// runs, the navigation stack over the core once it has answered, or the failure that stopped it. The core reaches no
// screen before Start answers, since every query fails until then and no screen retries one. sign-in adds the
// session's states after Started.
sealed interface CoreState {
    data object Starting : CoreState

    class Started(
        val core: CoreAPI,
    ) : CoreState

    // reason names the failure, as the core or the OS wrote it, under the one screen's fixed title.
    class Failed(
        val reason: String,
    ) : CoreState
}

// CoreStart starts the process's one core, over lifecycle, and reports where it is in state. process is the process's
// lifecycle, ProcessLifecycleOwner's on the phone.
class CoreStart(
    private val lifecycle: LifecycleService,
    private val core: CoreAPI,
    private val process: Lifecycle,
) {
    private val current = MutableStateFlow<CoreState>(CoreState.Starting)

    val state: StateFlow<CoreState> = current.asStateFlow()

    // start makes dataDirectory if it is missing and starts the core there. A failure is final: it means the data
    // directory is unusable, so nothing retries it. Once Start has answered, it sends Foreground once, at the process's
    // first ON_START, which may already have passed; the lifecycle adaptor sends every later one.
    suspend fun start(
        dataDirectory: File,
        serverUrl: String,
    ) {
        if (!dataDirectory.isDirectory && !dataDirectory.mkdirs()) {
            current.value = CoreState.Failed("the data directory could not be made")
            return
        }
        try {
            lifecycle.start(StartRequest(dataDirectory = dataDirectory.path, serverUrl = serverUrl))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (expected: Exception) {
            // The binding throws the core's error as a plain Exception, so a failed Start has no narrower type.
            current.value = CoreState.Failed(expected.message ?: expected.javaClass.name)
            return
        }
        current.value = CoreState.Started(core)
        process.currentStateFlow.first { it.isAtLeast(Lifecycle.State.STARTED) }
        lifecycle.foreground()
    }
}
