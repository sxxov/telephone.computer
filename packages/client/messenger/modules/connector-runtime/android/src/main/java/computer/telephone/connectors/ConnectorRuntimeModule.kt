package computer.telephone.connectors

import android.app.KeyguardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationManagerCompat
import computer.telephone.connectors.attachments.AttachmentFiles
import computer.telephone.connectors.pairing.PairingCodeDisplay
import computer.telephone.connectors.push.LiveNotifications
import computer.telephone.connectors.push.PushNotifier
import computer.telephone.connectors.push.PushState
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import mobile.LocalChangeSink
import mobile.Mobile
import mobile.Runtime
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

class ConnectorRuntimeModule : Module() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val nativeEvents = setOf("onSyncStatusChange", "onSetupStatusChange", "onMetaLoginStep", "onMediaChange")
    // Networks whose local change is already posted to the main thread.
    private val changeScheduled = ConcurrentHashMap.newKeySet<String>()

    override fun definition() =
        ModuleDefinition {
            Name("ConnectorRuntime")
            Events(
                "onLocalChange",
                "onReadModelChange",
                "onSyncStatusChange",
                "onSetupStatusChange",
                "onMetaLoginStep",
                "onMediaChange",
                "onPairingGuideChange",
            )

            Function("version") { Mobile.version() }

            // The copies of attachments made for the system's viewers do not outlive the run that made them (NU-08).
            OnCreate {
                appContext.reactContext?.let { AttachmentFiles.clearCopies(it) }
                // The pairing guide window moves with Back and Next on its own; the app is told (DR-04).
                PairingCodeDisplay.mirror = { change -> mainHandler.post { sendEvent("onPairingGuideChange", mapOf("change" to change)) } }
            }
            OnDestroy { PairingCodeDisplay.mirror = null }

            // A WhatsApp pairing code issued while the app leaves the screen stays in view in a
            // notification, when the guide window is not up, and the app coming back ends that (M11).
            OnActivityEntersBackground { appContext.reactContext?.let { PairingCodeDisplay.appLeft(it) } }
            OnActivityEntersForeground { appContext.reactContext?.let { PairingCodeDisplay.appReturned(it) } }

            // Opens the network's connector for the UI, or joins the one push work opened.
            AsyncFunction("open") { network: String ->
                require(network in setOf("whatsapp", "facebook_messenger", "instagram")) {
                    "Unsupported source network"
                }
                val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                val handle = ConnectorRuntimes.acquire(context, network, ConnectorRuntimes.Holder.UI)
                // Only messages sent from the first open on notify (M4b).
                PushState.arm(context, network, handle)
                handle.runtime.setLocalChangeSink(changeSink(context.applicationContext, network, handle))
                // The Instagram and Messenger sign-in window's cookies go from here to Go, never to JavaScript (NU-13).
                handle.runtime.setCookieSource(MetaLoginCookies(context.applicationContext))
                handle.runtime.identity()
            }

            // Ends the UI's hold; the runtime closes once no push pass holds it either.
            AsyncFunction("close") { network: String ->
                ConnectorRuntimes.release(network, ConnectorRuntimes.Holder.UI)
            }

            // The generated bridge: the Go runtime decodes, dispatches and encodes.
            AsyncFunction("call") { network: String, method: String, request: String ->
                activeRuntime(network).call(method, request)
            }

            // Generated platform calls (src/native/bridge.ts): answered here, with
            // no connector open, so they take no network.
            AsyncFunction("callPlatform") { method: String, request: String ->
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
                    "readPushToken" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        JSONObject().put("token", PushState.readToken(context) ?: JSONObject.NULL).toString()
                    }
                    "setPushRegistration" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        val registration = JSONObject(request)
                        JSONObject().put(
                            "armed",
                            PushState.register(context, registration.getString("network"), registration.getString("registrationId")),
                        ).toString()
                    }
                    // An unlinked network no longer has a relay registration here (M10).
                    "clearPushRegistration" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        JSONObject().put(
                            "cleared",
                            PushState.unregister(context, JSONObject(request).getString("network")),
                        ).toString()
                    }
                    // The chat on screen gets no notification, and opening it clears its own (M4b).
                    "setNotificationFocus" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        val focus = JSONObject(request)
                        val chatKey = focus.getString("chatKey")
                        val focused = focus.getBoolean("focused")
                        if (focused) PushNotifier.cancel(context, chatKey)
                        JSONObject().put("chatKey", PushState.setFocus(chatKey, focused) ?: JSONObject.NULL).toString()
                    }
                    // Whether the app may show notifications now (C132): `granted` or `denied`. Only an
                    // activity can say whether Android would still ask, and the first run asks through
                    // PermissionsAndroid, which reports a refusal for good itself. Asking is not answered
                    // here: a permission prompt needs an activity.
                    "readNotificationAuthorization" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        val granted = NotificationManagerCompat.from(context).areNotificationsEnabled()
                        JSONObject().put("status", if (granted) "granted" else "denied").toString()
                    }
                    "readNotificationSettings" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        JSONObject().put("previews", PushState.previews(context)).toString()
                    }
                    "setNotificationSettings" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        PushState.setPreviews(context, JSONObject(request).getBoolean("previews"))
                        JSONObject().put("previews", PushState.previews(context)).toString()
                    }
                    // An attachment's copy in the system's chooser, and removing the copies (NU-08).
                    "openFile", "clearAttachmentCopies" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        AttachmentFiles.call(context, appContext.currentActivity, method, request)
                    }
                    // The WhatsApp pairing guide and code in view while the person is in WhatsApp (M11, DR-04).
                    "startPairingGuide", "showPairingCode", "endPairingCode", "openWhatsApp" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        PairingCodeDisplay.call(context, appContext.currentActivity, method, request)
                    }
                    // The app went to the background: a job drains the sync work left (M4b).
                    "scheduleBackgroundSync" -> {
                        val context = requireNotNull(appContext.reactContext) { "Native app context is unavailable" }
                        val network = JSONObject(request).getString("network")
                        val pending = ConnectorRuntimes.active(network)?.runtime?.syncPending() == true
                        if (pending) BackgroundSync.schedule(context, network)
                        JSONObject().put("scheduled", pending).toString()
                    }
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
                val config = checkNotNull(BackgroundSync.config(context, origin, appVersion)) { "No API session is stored" }
                // A background run starts the service the same way, without JavaScript (M4b).
                BackgroundSync.remember(context, origin, appVersion)
                runtime.startSync(config)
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

    private fun activeRuntime(network: String): Runtime =
        checkNotNull(ConnectorRuntimes.active(network)) { "Local connector is closed" }.runtime

    // Delivers the runtime's content-free change hints to JavaScript while it
    // is still the network's open runtime; Go coalesces until the take. A
    // change may be a message that arrived on the open connection, so it also
    // schedules a live notification pass (M4b).
    private fun changeSink(context: Context, network: String, handle: ConnectorRuntimes.Handle) = object : LocalChangeSink {
        private fun current(connectionId: String, generation: String) =
            ConnectorRuntimes.active(network) === handle &&
                handle.identity.optString("connectionId") == connectionId &&
                handle.identity.optString("generation") == generation

        // A generated bridge event from Go: its name and encoded payload.
        override fun onNativeEvent(name: String, payload: String) {
            if (name in nativeEvents) mainHandler.post { sendEvent(name, mapOf("change" to payload)) }
        }

        override fun onLocalChange(source: String, connectionId: String, generation: String) {
            if (source != network || !current(connectionId, generation)) return
            LiveNotifications.changed(context, network)
            if (!changeScheduled.add(network)) return
            mainHandler.post {
                changeScheduled.remove(network)
                if (current(connectionId, generation)) {
                    sendEvent("onLocalChange", mapOf("version" to 1, "network" to source, "connectionId" to connectionId, "generation" to generation))
                    // Go coalesces changed chats until this take; chats left over wake the sink again.
                    val change = try { handle.runtime.takeLocalChange(connectionId, generation) } catch (failure: Exception) { "" }
                    if (change.isNotEmpty()) sendEvent("onReadModelChange", mapOf("change" to change))
                }
            }
        }
    }
}
