package computer.telephone.connectors.push

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import java.util.concurrent.ConcurrentHashMap

/**
 * Notifies messages that arrive while the connector is already connected, so
 * no push comes (plan064 M4b). The runtime's change hints schedule a live
 * pass per network; hints that come while one waits join it. The wait lets a
 * burst land in one pass, as Go's push pass waits for the store to go quiet.
 */
internal object LiveNotifications {
    // As notify.Quiet: the bridge stores a burst within about this long.
    private const val SETTLE_MS = 500L

    private val handler: Handler by lazy {
        Handler(HandlerThread("telephone-live-notifications").apply { start() }.looper)
    }
    private val scheduled = ConcurrentHashMap.newKeySet<String>()

    /** The network's store changed; never blocks the caller (Go's change goroutine). */
    fun changed(context: Context, network: String) {
        if (!scheduled.add(network)) return
        val application = context.applicationContext
        handler.postDelayed({
            // A change from here on schedules the next pass.
            scheduled.remove(network)
            try {
                PushWork.runLive(application, network)
            } catch (failure: Exception) {
                Log.e(PushWork.TAG, "push.pass_failed host=live error=${failure.javaClass.simpleName}")
            }
        }, SETTLE_MS)
    }
}
