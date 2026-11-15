package computer.telephone.app

import android.app.Application
import android.content.Context

// TelephoneApplication is the process's own code, made before any of its components. attachBaseContext is the first of
// its calls, before the content providers start, so the handler that strips an uncaught throwable's message is in place
// before any code of the app's can throw.
class TelephoneApplication : Application() {
    override fun attachBaseContext(base: Context) {
        StrippingHandler.install()
        super.attachBaseContext(base)
    }
}
