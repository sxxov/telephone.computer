package computer.telephone.app

import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.StartRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File

// CoreState is where the process's one core is, which the app's root draws: the launch window's colour while Start
// runs, the navigation stack over the core once it has answered, or the failure that stopped it. The core reaches no
// screen before Start answers, since every query fails until then and no screen retries one.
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

// CoreStart starts the process's one core, through calls, and reports where it is in state.
class CoreStart(
    private val calls: LifecycleCalls,
    private val core: CoreAPI,
) {
    private val current = MutableStateFlow<CoreState>(CoreState.Starting)

    val state: StateFlow<CoreState> = current.asStateFlow()

    // start makes dataDirectory if it is missing and starts the core there, with the rest of request, the build's own
    // (makeStartRequest). A failure is final: it means the data directory is unusable, so nothing retries it.
    suspend fun start(
        dataDirectory: File,
        request: StartRequest,
    ) {
        if (!dataDirectory.isDirectory && !dataDirectory.mkdirs()) {
            current.value = CoreState.Failed("the data directory could not be made")
            return
        }
        try {
            calls.start(request.copy(dataDirectory = dataDirectory.path))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (expected: Exception) {
            // The binding throws the core's error as a plain Exception, so a failed Start has no narrower type.
            current.value = CoreState.Failed(expected.message ?: expected.javaClass.name)
            return
        }
        current.value = CoreState.Started(core)
    }
}
