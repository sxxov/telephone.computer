package com.telephone.connectors

import android.content.Context
import android.os.UserManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import mobile.Mobile
import mobile.Runtime
import java.io.File

class ConnectorRuntimeModule : Module() {
    private val runtimes = mutableMapOf<String, Runtime>()

    override fun definition() =
        ModuleDefinition {
            Name("ConnectorRuntime")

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
                synchronized(runtimes) {
                    if (!runtimes.containsKey(network)) {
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
                        runtimes[network] = Mobile.open(network, database.absolutePath)
                    }
                    runtimes.getValue(network).identity()
                }
            }

            AsyncFunction("close") { network: String ->
                val runtime = synchronized(runtimes) { runtimes.remove(network) }
                runtime?.close()
            }

            AsyncFunction("readLocalContext") { network: String, connectionId: String, generation: String, accountId: String, query: String ->
                synchronized(runtimes) {
                    val runtime = requireNotNull(runtimes[network]) { "Local connector is closed" }
                    runtime.readLocalContext(connectionId, generation, accountId, query)
                }
            }

            AsyncFunction(
                "readEvents",
            ) { network: String, connectionId: String, generation: String, accountId: String, after: String, limit: Int ->
                synchronized(runtimes) {
                    val runtime = requireNotNull(runtimes[network]) { "Local connector is closed" }
                    runtime.readEvents(connectionId, generation, accountId, after, limit.toLong())
                }
            }

            AsyncFunction(
                "readRecentEvents",
            ) { network: String, connectionId: String, generation: String, accountId: String, before: String, limit: Int ->
                synchronized(runtimes) {
                    val runtime = requireNotNull(runtimes[network]) { "Local connector is closed" }
                    runtime.readRecentEvents(connectionId, generation, accountId, before, limit.toLong())
                }
            }

            AsyncFunction("readWhatsAppPreparationLink") { connectionId: String, generation: String, accountId: String ->
                synchronized(runtimes) {
                    val runtime = requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" }
                    runtime.readWhatsAppPreparationLink(connectionId, generation, accountId)
                }
            }

            AsyncFunction("preparePaidChatWindow") { connectionId: String, generation: String, scope: String, expectedAfterSequence: String ->
                synchronized(runtimes) {
                    val runtime = requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" }
                    runtime.preparePaidChatWindow(connectionId, generation, scope, expectedAfterSequence)
                }
            }

            AsyncFunction("readPaidChatUpload") { connectionId: String, generation: String, scope: String, windowId: String, subsetAfter: String, transport: String ->
                val runtime = synchronized(runtimes) { requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" } }
                runtime.readPaidChatUpload(connectionId, generation, scope, windowId, subsetAfter, transport)
            }

            AsyncFunction("recordPaidChatUploadResult") { connectionId: String, generation: String, scope: String, batchId: String, bodySha256: String, transport: String, result: String ->
                val runtime = synchronized(runtimes) { requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" } }
                runtime.recordPaidChatUploadResult(connectionId, generation, scope, batchId, bodySha256, transport, result)
            }

            AsyncFunction("listPendingPaidChatTerminals") { connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, afterBatchId: String, limit: Int ->
                val runtime = synchronized(runtimes) { requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" } }
                runtime.listPendingPaidChatTerminals(connectionId, generation, controlOrigin, actorId, installationId, afterBatchId, limit.toLong())
            }

            AsyncFunction("recordPaidChatTerminal") { connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, lookup: String, terminal: String ->
                val runtime = synchronized(runtimes) { requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" } }
                runtime.recordPaidChatTerminal(connectionId, generation, controlOrigin, actorId, installationId, lookup, terminal)
            }

            AsyncFunction(
                "listLinkedAccounts",
            ) { network: String, connectionId: String, generation: String, afterAccountId: String, limit: Int ->
                synchronized(runtimes) {
                    val runtime = requireNotNull(runtimes[network]) { "Local connector is closed" }
                    runtime.listLinkedAccounts(connectionId, generation, afterAccountId, limit.toLong())
                }
            }

            AsyncFunction("startWhatsAppPhoneLogin") { connectionId: String, generation: String ->
                val runtime =
                    synchronized(runtimes) {
                        requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" }
                    }
                runtime.startWhatsAppPhoneLogin(connectionId, generation)
            }

            AsyncFunction("nextWhatsAppPhoneLoginStep") { connectionId: String, generation: String, attemptId: String ->
                val runtime =
                    synchronized(runtimes) {
                        requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" }
                    }
                runtime.nextWhatsAppPhoneLoginStep(connectionId, generation, attemptId)
            }

            AsyncFunction("submitWhatsAppPhoneNumber") { connectionId: String, generation: String, attemptId: String, phoneNumber: String ->
                val runtime =
                    synchronized(runtimes) {
                        requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" }
                    }
                runtime.submitWhatsAppPhoneNumber(connectionId, generation, attemptId, phoneNumber)
            }

            AsyncFunction("cancelWhatsAppPhoneLogin") { connectionId: String, generation: String, attemptId: String ->
                val runtime =
                    synchronized(runtimes) {
                        requireNotNull(runtimes["whatsapp"]) { "Local connector is closed" }
                    }
                runtime.cancelWhatsAppPhoneLogin(connectionId, generation, attemptId)
            }

            AsyncFunction("startMetaLogin") { network: String, connectionId: String, generation: String ->
                requireMetaRuntime(network).startMetaLogin(connectionId, generation)
            }

            AsyncFunction("readMetaLoginStep") { network: String, connectionId: String, generation: String, attemptId: String ->
                requireMetaRuntime(network).readMetaLoginStep(connectionId, generation, attemptId)
            }

            AsyncFunction("submitMetaLoginStep") { network: String, submission: String ->
                requireMetaRuntime(network).submitMetaLoginStep(submission)
            }

            AsyncFunction("cancelMetaLogin") { network: String, connectionId: String, generation: String, attemptId: String ->
                requireMetaRuntime(network).cancelMetaLogin(connectionId, generation, attemptId)
            }
        }

    private fun requireMetaRuntime(network: String): Runtime {
        require(network == "instagram" || network == "facebook_messenger") {
            "Meta login requires an Instagram or Messenger connector"
        }
        return synchronized(runtimes) {
            requireNotNull(runtimes[network]) { "Local connector is closed" }
        }
    }
}
