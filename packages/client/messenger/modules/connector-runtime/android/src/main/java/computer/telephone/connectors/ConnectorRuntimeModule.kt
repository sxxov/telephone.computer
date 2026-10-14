package computer.telephone.connectors

import android.app.KeyguardManager
import android.content.Context
import android.os.UserManager
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import mobile.Mobile
import mobile.Runtime
import mobile.LocalChangeSink
import org.json.JSONObject
import java.io.File

class ConnectorRuntimeModule : Module() {
    private enum class RuntimeState { OPENING, ACTIVE, CLOSING }
    private class RuntimeSlot {
        var state = RuntimeState.OPENING
        var runtime: Runtime? = null
        var identity: JSONObject? = null
        var sink: LocalChangeSink? = null
        var changeScheduled = false
    }
    private val runtimes = mutableMapOf<String, RuntimeSlot>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val nativeEvents = setOf("onSyncStatusChange", "onMetaLoginStep")

    override fun definition() =
        ModuleDefinition {
            Name("ConnectorRuntime")
            Events("onLocalChange", "onReadModelChange", "onSyncStatusChange", "onMetaLoginStep")

            Function("version") { Mobile.version() }

            AsyncFunction("open") { network: String ->
                require(network in setOf("whatsapp", "facebook_messenger", "instagram")) {
                    "Unsupported source network"
                }
                val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                val userManager = context.getSystemService(Context.USER_SERVICE) as UserManager
                check(userManager.isUserUnlocked && !context.isDeviceProtectedStorage) {
                    "Credential-encrypted storage is unavailable"
                }
                val reservation = synchronized(runtimes) {
                    val existing = runtimes[network]
                    if (existing?.state == RuntimeState.ACTIVE) {
                        Pair(existing, requireNotNull(existing.runtime).identity())
                    } else {
                        check(existing == null || (existing.state == RuntimeState.CLOSING && existing.runtime?.closeComplete() == true)) {
                            "Local connector is opening or closing"
                        }
                        val slot = RuntimeSlot()
                        runtimes[network] = slot
                        Pair(slot, null)
                    }
                }
                val identity = reservation.second
                if (identity != null) identity else {
                    val slot = reservation.first
                    try {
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
                        val closing = synchronized(runtimes) {
                            slot.runtime = runtime
                            if (slot.state == RuntimeState.CLOSING) true else {
                                slot.state = RuntimeState.ACTIVE
                                false
                            }
                        }
                        if (closing) {
                            try { runtime.close() } finally { retireClosedRuntime(network, slot, runtime) }
                            error("Local connector was closed while opening")
                        }
                        val identity = JSONObject(runtime.identity())
                        val sink = object : LocalChangeSink {
                            // A generated bridge event from Go: its name and encoded payload.
                            override fun onNativeEvent(name: String, payload: String) {
                                if (name in nativeEvents) mainHandler.post { sendEvent(name, mapOf("change" to payload)) }
                            }

                            override fun onLocalChange(source: String, connectionId: String, generation: String) {
                                val schedule = synchronized(runtimes) {
                                    if (runtimes[source] !== slot || slot.state != RuntimeState.ACTIVE || slot.runtime !== runtime || slot.identity?.optString("connectionId") != connectionId || slot.identity?.optString("generation") != generation || slot.changeScheduled) false else {
                                        slot.changeScheduled = true
                                        true
                                    }
                                }
                                if (schedule) mainHandler.post {
                                    val deliver = synchronized(runtimes) {
                                        slot.changeScheduled = false
                                        runtimes[source] === slot && slot.state == RuntimeState.ACTIVE && slot.runtime === runtime && slot.identity?.optString("generation") == generation && slot.identity?.optString("connectionId") == connectionId
                                    }
                                    if (deliver) {
                                        sendEvent("onLocalChange", mapOf("version" to 1, "network" to source, "connectionId" to connectionId, "generation" to generation))
                                        // Go coalesces changed chats until this take; chats left over wake the sink again.
                                        val change = try { runtime.takeLocalChange(connectionId, generation) } catch (failure: Exception) { "" }
                                        if (change.isNotEmpty()) sendEvent("onReadModelChange", mapOf("change" to change))
                                    }
                                }
                            }
                        }
                        synchronized(runtimes) { slot.identity = identity; slot.sink = sink }
                        runtime.setLocalChangeSink(sink)
                        runtime.identity()
                    } catch (failure: Throwable) {
                        synchronized(runtimes) {
                            if (runtimes[network] === slot && slot.runtime == null) runtimes.remove(network)
                        }
                        throw failure
                    }
                }
            }

            AsyncFunction("close") { network: String ->
                val closing = synchronized(runtimes) {
                    runtimes[network]?.let { slot ->
                        slot.state = RuntimeState.CLOSING
                        Pair(slot, slot.runtime)
                    }
                }
                if (closing != null) {
                    val runtime = checkNotNull(closing.second) { "Local connector close is pending opening" }
                    try { runtime.close() } finally { retireClosedRuntime(network, closing.first, runtime) }
                }
            }

            // The generated bridge: the Go runtime decodes, dispatches and encodes.
            AsyncFunction("call") { network: String, method: String, request: String ->
                activeRuntime(network).call(method, request)
            }

            // Generated platform calls (src/native/bridge.ts): answered here, with
            // no connector open, so they take no network.
            AsyncFunction("callPlatform") { method: String, _: String ->
                when (method) {
                    "readDeviceSecurity" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        // Without a secure lock screen the credential-encrypted storage the
                        // connector uses is not bound to a user secret, so the app warns (C102).
                        val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
                        JSONObject().put("passcodeSet", keyguard.isDeviceSecure).toString()
                    }
                    // The local database keeps expo-sqlite's default directory: the backup
                    // rules (plugins/android-no-backup.cjs) already keep it out of cloud
                    // backup and device transfer (C102), so there is nothing to prepare.
                    "prepareLocalDatabaseDirectory" -> JSONObject().put("directory", JSONObject.NULL).toString()
                    else -> throw IllegalArgumentException("Unsupported platform call")
                }
            }

            AsyncFunction(
                "readEvents",
            ) { network: String, connectionId: String, generation: String, accountId: String, after: String, limit: Int ->
                val runtime = activeRuntime(network)
                runtime.readEvents(connectionId, generation, accountId, after, limit.toLong())
            }

            AsyncFunction(
                "readRecentEvents",
            ) { network: String, connectionId: String, generation: String, accountId: String, before: String, limit: Int ->
                val runtime = activeRuntime(network)
                runtime.readRecentEvents(connectionId, generation, accountId, before, limit.toLong())
            }

            // Starts the Go sync service with the API session this module reads
            // from SecureStore, so the session never passes through JavaScript.
            AsyncFunction("startSync") { network: String, origin: String, appVersion: String ->
                val runtime = activeRuntime(network)
                val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                val session = checkNotNull(StoredSession.read(context, origin)) { "No API session is stored" }
                val config = JSONObject()
                    .put("origin", origin)
                    .put("appVersion", appVersion)
                    .put("timezone", java.util.TimeZone.getDefault().id)
                    .put("session", session)
                runtime.startSync(config.toString())
            }

            AsyncFunction("stopSync") { network: String ->
                activeRuntime(network).stopSync()
            }

            AsyncFunction(
                "listLinkedAccounts",
            ) { network: String, connectionId: String, generation: String, afterAccountId: String, limit: Int ->
                val runtime = activeRuntime(network)
                runtime.listLinkedAccounts(connectionId, generation, afterAccountId, limit.toLong())
            }

            AsyncFunction("startWhatsAppPhoneLogin") { connectionId: String, generation: String ->
                val runtime = activeRuntime("whatsapp")
                runtime.startWhatsAppPhoneLogin(connectionId, generation)
            }

            AsyncFunction("nextWhatsAppPhoneLoginStep") { connectionId: String, generation: String, attemptId: String ->
                val runtime = activeRuntime("whatsapp")
                runtime.nextWhatsAppPhoneLoginStep(connectionId, generation, attemptId)
            }

            AsyncFunction("submitWhatsAppPhoneNumber") { connectionId: String, generation: String, attemptId: String, phoneNumber: String ->
                val runtime = activeRuntime("whatsapp")
                runtime.submitWhatsAppPhoneNumber(connectionId, generation, attemptId, phoneNumber)
            }

            AsyncFunction("cancelWhatsAppPhoneLogin") { connectionId: String, generation: String, attemptId: String ->
                val runtime = activeRuntime("whatsapp")
                runtime.cancelWhatsAppPhoneLogin(connectionId, generation, attemptId)
            }
        }

    private fun activeRuntime(network: String): Runtime = synchronized(runtimes) {
        val slot = checkNotNull(runtimes[network]) { "Local connector is closed" }
        check(slot.state == RuntimeState.ACTIVE) { "Local connector is opening or closing" }
        requireNotNull(slot.runtime)
    }

    private fun retireClosedRuntime(network: String, slot: RuntimeSlot, runtime: Runtime) {
        if (!runtime.closeComplete()) return
        synchronized(runtimes) {
            if (runtimes[network] === slot && slot.state == RuntimeState.CLOSING) runtimes.remove(network)
        }
    }
}
