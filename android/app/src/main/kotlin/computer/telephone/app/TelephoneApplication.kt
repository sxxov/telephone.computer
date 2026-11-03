package computer.telephone.app

import android.app.Application
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.lifecycle.lifecycleScope
import computer.telephone.corebinding.GoCoreTransport
import computer.telephone.coreclient.CoreAPI
import computer.telephone.coreclient.CoreAPIClient
import computer.telephone.coreclient.StartRequest
import kotlinx.coroutines.launch

// TelephoneApplication holds the process's one core, and starts it as the process starts (RFC 5.6), before any screen
// calls it. The adapter that maps the process's foreground and background to the core joins it with the first slice.
class TelephoneApplication : Application() {
    // The core asks the platform host nothing yet, so a call to it is the core's bug.
    val core: CoreAPI = CoreAPIClient(GoCoreTransport { method, _ -> error("no platform host method $method") })

    override fun onCreate() {
        super.onCreate()
        ProcessLifecycleOwner.get().lifecycleScope.launch { core.start(StartRequest(dataDirectory = filesDir.path)) }
    }
}
