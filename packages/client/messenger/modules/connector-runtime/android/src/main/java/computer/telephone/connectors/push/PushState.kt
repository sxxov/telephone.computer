package computer.telephone.connectors.push

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import computer.telephone.connectors.ConnectorRuntimes
import java.util.concurrent.TimeUnit

/**
 * What push work keeps between pushes (plan064 M0), in the app's private
 * preferences, which the backup rules exclude (C102): which source network
 * each relay registration serves, and each connection's notification cursor.
 * Ids and sequences only; no content and no secret.
 */
internal object PushState {
    private const val PREFERENCES = "telephone-computer-push"
    private const val TOKEN_WAIT_SECONDS = 20L

    private fun preferences(context: Context) =
        context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    /**
     * This installation's FCM token, or null in a build without a Firebase
     * configuration. Play services failures reject, and the app tries again
     * at its next start.
     */
    fun readToken(context: Context): String? {
        if (FirebaseApp.getApps(context.applicationContext).isEmpty()) return null
        return Tasks.await(FirebaseMessaging.getInstance().token, TOKEN_WAIT_SECONDS, TimeUnit.SECONDS)
    }

    /**
     * Records that `registrationId` serves `network`, replacing the network's
     * earlier registration, and arms the connection's notification cursor at
     * the newest message when it has none. False while the connector is
     * closed: the first pass then starts where the runtime opened.
     */
    fun register(context: Context, network: String, registrationId: String): Boolean {
        val stored = preferences(context)
        val editor = stored.edit()
        for ((key, value) in stored.all) {
            if (key.startsWith("registration.") && value == network) editor.remove(key)
        }
        editor.putString("registration.$registrationId", network).apply()
        val handle = ConnectorRuntimes.active(network) ?: return false
        val connectionId = handle.identity.getString("connectionId")
        if (cursor(context, network, connectionId).isEmpty()) {
            setCursor(context, network, connectionId, handle.runtime.notificationCursor())
        }
        return true
    }

    /** The source network a push's registration serves, or null for one this phone no longer holds. */
    fun network(context: Context, registrationId: String): String? =
        preferences(context).getString("registration.$registrationId", null)

    /** The connection's cursor: the newest sequence a pass saw, or "" before the first. */
    fun cursor(context: Context, network: String, connectionId: String): String =
        preferences(context).getString("cursor.$network.$connectionId", null) ?: ""

    fun setCursor(context: Context, network: String, connectionId: String, cursor: String) {
        preferences(context).edit().putString("cursor.$network.$connectionId", cursor).apply()
    }
}
