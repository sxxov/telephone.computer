package computer.telephone.connectors.push

import android.content.Context
import computer.telephone.connectors.BackgroundSync

/**
 * The relay's feed doorbell (plan064 M4d, C120): an FCM data message of type
 * "feed" that says the user's change feed moved, with no id and no content.
 * It never posts a notification and never opens the UI. The server's feed is
 * the authority and JavaScript reads it at start and on return to the
 * foreground; the doorbell wakes only what native code can do alone: the sync
 * service asks again about chats it parked as unfunded (the hint the app sends
 * after a selection change), and a background run drains what that brings due.
 */
internal object FeedDoorbell {
    /** The data `type` of a doorbell (DoorbellData in packages/common/contracts/http/push.ts); a source push has none. */
    const val TYPE = "feed"

    /**
     * Asks every network this phone registered for to end its `not_entitled`
     * parking and sync; the API still decides, so a chat still unfunded parks
     * again. Returns how many networks it asked.
     */
    fun ring(context: Context): Int {
        val networks = PushState.networks(context)
        for (network in networks) BackgroundSync.scheduleResume(context, network)
        return networks.size
    }
}
