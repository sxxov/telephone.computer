package computer.telephone.connectors.push

import android.os.SystemClock
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives the relay's FCM data messages (plan064 M0). A message names its
 * relay registration and may carry the source's web push ciphertext; either
 * way it is a wake-up: the connector fetches from the source itself, and the
 * ciphertext is not read. A feed doorbell (M4d) names nothing: it wakes background
 * sync. Only booleans, priorities and durations are logged.
 */
class PushMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val receivedAt = SystemClock.elapsedRealtime()
        if (message.data["type"] == FeedDoorbell.TYPE) {
            val networks = FeedDoorbell.ring(applicationContext)
            Log.i(
                PushWork.TAG,
                "push.doorbell networks=$networks priority=${message.priority} " +
                    "sentAgoMs=${System.currentTimeMillis() - message.sentTime}",
            )
            return
        }
        val registration = message.data["registration"]
        val network = registration?.let { PushState.network(applicationContext, it) }
        Log.i(
            PushWork.TAG,
            "push.received known=${network != null} ciphertext=${message.data.containsKey("body")} " +
                "priority=${message.priority} originalPriority=${message.originalPriority} " +
                "sentAgoMs=${System.currentTimeMillis() - message.sentTime}",
        )
        val sentHigh = message.originalPriority == RemoteMessage.PRIORITY_HIGH
        val deliveredHigh = message.priority == RemoteMessage.PRIORITY_HIGH
        Doorbells.received(applicationContext, sentHigh, deliveredHigh, registered = network != null)
        if (network == null) return
        val sentNormal = message.originalPriority == RemoteMessage.PRIORITY_NORMAL
        PushWork.start(applicationContext, network, deliveredHigh, sentNormal, receivedAt)
    }

    // FCM rotated the token: the relay registrations follow it now (M4b), and the app checks again at its next start.
    override fun onNewToken(token: String) {
        Log.i(PushWork.TAG, "push.token_changed")
        PushTokenWorker.enqueue(applicationContext)
    }
}
