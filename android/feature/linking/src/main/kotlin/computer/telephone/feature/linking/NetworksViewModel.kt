package computer.telephone.feature.linking

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.LinkFlow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

// NetworksState is the chat apps the person can link: one row per network, its first flow, in the connectors' own
// order. networks is null until LinkFlows answers; failed is set when it did not.
data class NetworksState(
    val networks: List<LinkFlow>? = null,
    val failed: Boolean = false,
)

// NetworksViewModel reads the build's link flows once it is made, and again on Try again.
class NetworksViewModel(
    private val core: CoreAPI,
) : ViewModel() {
    private val current = MutableStateFlow(NetworksState())

    val state: StateFlow<NetworksState> = current.asStateFlow()

    init {
        load()
    }

    fun load() {
        viewModelScope.launch {
            current.value =
                try {
                    NetworksState(networks = core.linkFlows().flows.distinctBy { it.networkName })
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (expected: Exception) {
                    // The binding throws the core's error as a plain Exception, so a failed call has no narrower type.
                    NetworksState(failed = true)
                }
        }
    }
}
