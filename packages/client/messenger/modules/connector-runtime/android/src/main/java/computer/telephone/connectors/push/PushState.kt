package computer.telephone.connectors.push

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import computer.telephone.connectors.ConnectorRuntimes
import java.util.concurrent.TimeUnit

/**
 * What notification work keeps between passes (plan064 M0, M4b), in the
 * app's private preferences, which the backup rules exclude (C102): which
 * source network each relay registration serves, each connection's
 * notification cursor, and whether notifications show the sender and a
 * preview (C61). Ids, sequences and a switch only; no content and no secret.
 */
internal object PushState {
    private const val PREFERENCES = "telephone-computer-push"
    private const val TOKEN_WAIT_SECONDS = 20L
    private const val PREVIEWS = "settings.previews"

    // The chat the app shows, from JavaScript (setNotificationFocus); memory
    // only, so a new process starts with none.
    @Volatile
    private var focusedChat: String? = null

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
     * earlier registration, and arms the connection's notification cursor
     * when it has none. False while the connector is closed.
     */
    fun register(context: Context, network: String, registrationId: String): Boolean {
        val stored = preferences(context)
        val editor = stored.edit()
        for ((key, value) in stored.all) {
            if (key.startsWith("registration.") && value == network) editor.remove(key)
        }
        editor.putString("registration.$registrationId", network).apply()
        val handle = ConnectorRuntimes.active(network) ?: return false
        arm(context, network, handle)
        return true
    }

    /**
     * Forgets the relay registrations that serve `network`, after its account
     * was unlinked (M10): a push naming one then wakes nothing, and the network
     * no longer counts in `networks`. Returns how many it removed.
     */
    fun unregister(context: Context, network: String): Int {
        val stored = preferences(context)
        val editor = stored.edit()
        var removed = 0
        for ((key, value) in stored.all) {
            if (key.startsWith("registration.") && value == network) {
                editor.remove(key)
                removed += 1
            }
        }
        check(editor.commit()) { "Push registration not removed" }
        return removed
    }

    /**
     * Arms the connection's notification cursor the first time this phone
     * opens it: at the newest message and the current time, so only messages
     * sent from now on notify, never the history a source hands over later.
     */
    fun arm(context: Context, network: String, handle: ConnectorRuntimes.Handle) {
        val connectionId = handle.identity.getString("connectionId")
        if (cursor(context, network, connectionId).isEmpty()) {
            setCursor(context, network, connectionId, handle.runtime.notificationCursor())
        }
    }

    /** The source networks this phone holds a relay registration for: the ones whose chats its sync service may park. */
    fun networks(context: Context): Set<String> =
        preferences(context).all
            .filter { (key, _) -> key.startsWith("registration.") }
            .values
            .filterIsInstance<String>()
            .toSet()

    /** The source network a push's registration serves, or null for one this phone no longer holds. */
    fun network(context: Context, registrationId: String): String? =
        preferences(context).getString("registration.$registrationId", null)

    /** The connection's cursor: what passes have seen and when it was armed, or "" before arming. */
    fun cursor(context: Context, network: String, connectionId: String): String =
        preferences(context).getString("cursor.$network.$connectionId", null) ?: ""

    /**
     * Keeps the cursor before the pass returns, so a process killed right
     * after a pass does not notify the same messages again.
     */
    fun setCursor(context: Context, network: String, connectionId: String, cursor: String) {
        check(preferences(context).edit().putString("cursor.$network.$connectionId", cursor).commit()) {
            "Notification cursor not saved"
        }
    }

    /** Whether notifications show the sender and a preview (C61); on by default. */
    fun previews(context: Context): Boolean = preferences(context).getBoolean(PREVIEWS, true)

    fun setPreviews(context: Context, previews: Boolean) {
        check(preferences(context).edit().putBoolean(PREVIEWS, previews).commit()) {
            "Notification setting not saved"
        }
    }

    /**
     * The app shows `chatKey` (`focused`), or stopped showing it. Leaving a
     * chat clears the focus only if it is still that chat, so the order in
     * which two screens report does not matter.
     */
    fun setFocus(chatKey: String, focused: Boolean): String? = synchronized(this) {
        if (focused) {
            focusedChat = chatKey
        } else if (focusedChat == chatKey) {
            focusedChat = null
        }
        focusedChat
    }

    fun focused(): String? = focusedChat
}
