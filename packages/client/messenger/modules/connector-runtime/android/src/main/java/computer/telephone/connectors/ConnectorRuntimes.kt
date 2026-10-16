package computer.telephone.connectors

import android.content.Context
import android.os.UserManager
import mobile.Mobile
import mobile.Runtime
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * The process's Go connector runtimes, one per source network. The app's UI
 * (the native module) and push work (plan064 M0) share them: two runtimes on
 * one connector database would connect the same source session twice. A
 * runtime stays open while the UI or any push pass holds it.
 */
internal object ConnectorRuntimes {
    enum class Holder { UI, PUSH }

    class Handle(val runtime: Runtime, val identity: JSONObject)

    private class Slot(val handle: Handle) {
        var uiHeld = false
        var pushHolds = 0
    }

    private val networks = setOf("whatsapp", "facebook_messenger", "instagram")
    private val locks = networks.associateWith { Any() }
    private val slots = ConcurrentHashMap<String, Slot>()
    // A runtime whose close is still draining; its database is not reopened until it finishes.
    private val closing = ConcurrentHashMap<String, Runtime>()

    private fun lock(network: String): Any = requireNotNull(locks[network]) { "Unsupported source network" }

    /** The open runtime of `network`, opening it for `holder` when needed. */
    fun acquire(context: Context, network: String, holder: Holder): Handle = synchronized(lock(network)) {
        val slot = slots[network] ?: Slot(open(context, network)).also { slots[network] = it }
        when (holder) {
            Holder.UI -> slot.uiHeld = true
            Holder.PUSH -> slot.pushHolds += 1
        }
        slot.handle
    }

    /**
     * Holds `network`'s runtime for `holder` only while it is already open:
     * a pass for messages that arrived on a live connection (M4b) never opens
     * the connector itself.
     */
    fun acquireOpen(network: String, holder: Holder): Handle? = synchronized(lock(network)) {
        val slot = slots[network] ?: return null
        when (holder) {
            Holder.UI -> slot.uiHeld = true
            Holder.PUSH -> slot.pushHolds += 1
        }
        slot.handle
    }

    /** Ends `holder`'s hold; the last hold closes the runtime. */
    fun release(network: String, holder: Holder) {
        val runtime = synchronized(lock(network)) {
            val slot = slots[network] ?: return
            when (holder) {
                Holder.UI -> slot.uiHeld = false
                Holder.PUSH -> slot.pushHolds = maxOf(0, slot.pushHolds - 1)
            }
            if (slot.uiHeld || slot.pushHolds > 0) return
            slots.remove(network)
            closing[network] = slot.handle.runtime
            slot.handle.runtime
        }
        try {
            runtime.close()
        } finally {
            if (runtime.closeComplete()) closing.remove(network, runtime)
        }
    }

    /**
     * Runs `action` unless the app's UI holds `network`'s runtime, in which
     * case the app owns its sync service. The check and the action are one
     * step under the network's lock, so the UI cannot take its hold between
     * them and then find the service stopped. True when `action` ran.
     */
    fun unlessHeldByUi(network: String, action: () -> Unit): Boolean = synchronized(lock(network)) {
        if (slots[network]?.uiHeld == true) return false
        action()
        true
    }

    /** The open runtime of `network`, if any; reads never wait for an open. */
    fun active(network: String): Handle? = slots[network]?.handle

    private fun open(context: Context, network: String): Handle {
        val userManager = context.getSystemService(Context.USER_SERVICE) as UserManager
        check(userManager.isUserUnlocked && !context.isDeviceProtectedStorage) {
            "Credential-encrypted storage is unavailable"
        }
        closing[network]?.let { previous ->
            check(previous.closeComplete()) { "Local connector is closing" }
            closing.remove(network, previous)
        }
        val directory = File(context.noBackupFilesDir, "connector")
        check(directory.isDirectory || directory.mkdirs()) { "Cannot create connector directory" }
        val database = File(directory, "$network.sqlite3")
        if (!database.exists()) {
            check(database.createNewFile()) { "Cannot create connector database" }
        }
        check(database.isFile && database.setReadable(false, false) && database.setWritable(false, false)) {
            "Connector database is not private"
        }
        check(database.setReadable(true, true) && database.setWritable(true, true)) {
            "Cannot restrict connector database"
        }
        val runtime = Mobile.open(network, database.absolutePath)
        return Handle(runtime, JSONObject(runtime.identity()))
    }
}
