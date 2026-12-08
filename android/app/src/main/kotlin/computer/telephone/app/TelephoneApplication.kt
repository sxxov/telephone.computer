package computer.telephone.app

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import androidx.lifecycle.ProcessLifecycleOwner
import computer.telephone.core.binding.GoCoreTransport
import computer.telephone.core.client.CoreAPIClient
import computer.telephone.core.client.LifecycleServiceClient
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.io.File

// TelephoneApplication is the process's own code, made before any of its components. attachBaseContext is the first of
// its calls, before the content providers start, so the handler that strips an uncaught throwable's message is in place
// before any code of the app's can throw. onCreate makes the process's one core and starts it at once, in
// noBackupFilesDir, which no backup or device transfer reads (C102); BuildConfig.SERVER_URL is the only server URL the
// app reads.
class TelephoneApplication : Application() {
    private lateinit var coreStart: CoreStart

    // coreState is what MainActivity's root draws. Android makes every activity after onCreate has returned.
    val coreState: StateFlow<CoreState> get() = coreStart.state

    override fun attachBaseContext(base: Context) {
        StrippingHandler.install()
        super.attachBaseContext(base)
    }

    override fun onCreate() {
        super.onCreate()
        val transport = GoCoreTransport(DeviceHost(File(noBackupFilesDir, "secrets"), KeystoreKeys()))
        val main = MainScope()
        val calls = LifecycleCalls(LifecycleServiceClient(transport), main)
        coreStart = CoreStart(calls, CoreAPIClient(transport))
        ProcessLifecycleOwner.get().lifecycle.addObserver(calls)
        reportDefaultNetwork(getSystemService(ConnectivityManager::class.java), calls)
        main.launch { coreStart.start(File(noBackupFilesDir, "core"), BuildConfig.SERVER_URL) }
    }
}
