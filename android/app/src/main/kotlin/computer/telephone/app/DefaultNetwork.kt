package computer.telephone.app

import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper

// reportDefaultNetwork hands calls each change of the default network, on the main thread, where calls runs: the
// callback without a Handler (the Handler overload needs API 26) runs on the OS's own thread. Android reports the
// network in use as soon as the app listens, and nothing at all when there is none, so that case is read here,
// before any callback can run. It calls onLost only when no network replaces the lost one; a switch arrives as
// onAvailable.
fun reportDefaultNetwork(
    connectivity: ConnectivityManager,
    calls: LifecycleCalls,
) {
    val main = Handler(Looper.getMainLooper())
    connectivity.registerDefaultNetworkCallback(
        object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post { calls.reportNetwork(network.networkHandle) }
            }

            override fun onLost(network: Network) {
                main.post { calls.reportNetwork(null) }
            }
        },
    )
    if (connectivity.activeNetwork == null) calls.reportNetwork(null)
}
