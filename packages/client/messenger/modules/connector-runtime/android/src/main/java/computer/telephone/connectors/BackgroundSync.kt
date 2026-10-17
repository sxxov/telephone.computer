package computer.telephone.connectors

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import computer.telephone.connectors.push.PushNotifier
import org.json.JSONObject
import java.util.TimeZone

/**
 * Background sync (plan064 M4b): WorkManager runs the Go sync service while
 * the app is in the background, so a window of messages that arrived reaches
 * its paid group without the app open. Runs are started by events only:
 * after a push or live notification pass, and when the app goes to the
 * background with work left. Logs carry counts and states only.
 */
internal object BackgroundSync {
    private const val PREFERENCES = "telephone-computer-sync"
    const val TAG = "TelephoneSync"
    private const val INSTALLATION_KEY = "telephone-computer_installation-id_v1"

    private fun preferences(context: Context) =
        context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    /**
     * The sync service's configuration for `origin`, with the API session
     * read from the keychain; null when no session is stored (signed out).
     */
    fun config(context: Context, origin: String, appVersion: String): String? {
        val session = StoredSession.read(context, origin) ?: return null
        // The installation id the app keeps beside the session (src/data/installation.ts), which the sync
        // service registers the phone with: empty when the app has not made one yet or the item cannot be
        // read, which the service reports as a failing fact instead of not starting. The model is the
        // phone's own name, which Settings lists with the device (M13).
        val installation = runCatching { StoredSession.readItem(context, INSTALLATION_KEY) }.getOrNull() ?: ""
        return JSONObject()
            .put("origin", origin)
            .put("appVersion", appVersion)
            .put("timezone", TimeZone.getDefault().id)
            .put("session", session)
            .put("installation", installation)
            .put("model", Build.MODEL.orEmpty())
            .toString()
    }

    /** Remembers where the app syncs, so a background run can start the service without JavaScript. Not secret. */
    fun remember(context: Context, origin: String, appVersion: String) {
        preferences(context).edit().putString("origin", origin).putString("appVersion", appVersion).apply()
    }

    /** The configuration the app last started the service with, current session included; null when signed out. */
    fun storedConfig(context: Context): String? {
        val stored = preferences(context)
        val origin = stored.getString("origin", null) ?: return null
        val appVersion = stored.getString("appVersion", null) ?: return null
        return config(context, origin, appVersion)
    }

    /**
     * The feed doorbell (M4d) asks the next run of `network` to end the sync
     * service's `not_entitled` parking first, then schedules one. The hint is
     * kept in the preferences, so a run that is already waiting takes it too,
     * and one that has passed its check leaves it for the run queued after.
     */
    fun scheduleResume(context: Context, network: String) {
        check(preferences(context).edit().putBoolean("resume.$network", true).commit()) { "Resume hint not saved" }
        schedule(context, network)
    }

    /** Whether a doorbell asked for a resume since the last run took it; taking it clears it. */
    fun takeResume(context: Context, network: String): Boolean {
        val stored = preferences(context)
        if (!stored.getBoolean("resume.$network", false)) return false
        stored.edit().remove("resume.$network").apply()
        return true
    }

    /**
     * Schedules one background run for `network`: after the running one when
     * one runs, never a second waiting one. Expedited while quota allows.
     */
    fun schedule(context: Context, network: String) {
        val manager = WorkManager.getInstance(context.applicationContext)
        val name = "sync-$network"
        val waiting = manager.getWorkInfosForUniqueWork(name).get().any {
            it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.BLOCKED
        }
        if (waiting) return
        val request = OneTimeWorkRequest.Builder(SyncWorker::class.java)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInputData(Data.Builder().putString(SyncWorker.INPUT_NETWORK, network).build())
            .build()
        manager.enqueueUniqueWork(name, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        Log.i(TAG, "sync.background_scheduled network=$network")
    }
}

/**
 * One background run: hold the network's connector, start the sync service
 * unless it already runs, drain its queue within BACKGROUND_SYNC_BUDGET_MS
 * (Go), and stop the service it started unless the app's UI holds the
 * connector by then. Stopping gives back the upload locks.
 */
class SyncWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    companion object {
        const val INPUT_NETWORK = "network"
        // A connector that cannot open (before the first unlock) is tried again this many times.
        private const val MAX_ATTEMPTS = 3
    }

    @Volatile
    private var held: ConnectorRuntimes.Handle? = null

    override fun doWork(): Result {
        val network = inputData.getString(INPUT_NETWORK) ?: return Result.failure()
        val config = BackgroundSync.storedConfig(applicationContext) ?: return Result.success()
        val handle = try {
            ConnectorRuntimes.acquire(applicationContext, network, ConnectorRuntimes.Holder.PUSH)
        } catch (closed: IllegalStateException) {
            // Credential-encrypted storage is locked until the first unlock after a boot.
            Log.w(BackgroundSync.TAG, "sync.background_deferred network=$network")
            return if (runAttemptCount + 1 < MAX_ATTEMPTS) Result.retry() else Result.success()
        }
        held = handle
        try {
            if (isStopped) return Result.success()
            val started = !handle.runtime.syncRunning()
            if (started) handle.runtime.startSync(config)
            // A feed doorbell (M4d): paid groups may fund the parked chats now, so they are asked about again first.
            val resumed = !isStopped &&
                BackgroundSync.takeResume(applicationContext, network) &&
                resumeSync(handle, network)
            // A run the system already stopped does not start a drain; one stopped later is ended by StopDrain.
            val outcome = if (isStopped) null else JSONObject(handle.runtime.drainSync())
            val stopped = started && ConnectorRuntimes.unlessHeldByUi(network) { handle.runtime.stopSync() }
            Log.i(
                BackgroundSync.TAG,
                "sync.background_drained network=$network idle=${outcome?.getBoolean("idle")} " +
                    "state=${outcome?.getString("state")} queued=${outcome?.getLong("queued")} " +
                    "resumed=$resumed stopped=$stopped",
            )
        } finally {
            held = null
            ConnectorRuntimes.release(network, ConnectorRuntimes.Holder.PUSH)
        }
        return Result.success()
    }

    /**
     * The `resumeSync` call the app's own hint makes, from the handle's identity: the sync service ends its
     * `not_entitled` parking and plans those chats again. A failure is logged and the drain goes on.
     */
    private fun resumeSync(handle: ConnectorRuntimes.Handle, network: String): Boolean {
        val identity = handle.identity
        val request = JSONObject()
            .put("network", identity.getString("network"))
            .put("connectionId", identity.getString("connectionId"))
            .put("generation", identity.getString("generation"))
        return try {
            handle.runtime.call("resumeSync", request.toString())
            true
        } catch (failure: Exception) {
            Log.w(BackgroundSync.TAG, "sync.resume_failed network=$network error=${failure.javaClass.simpleName}")
            false
        }
    }

    // The system is ending the run: the drain returns, and doWork stops the service it started.
    override fun onStopped() {
        held?.runtime?.stopDrain()
    }

    // Before Android 12 an expedited job runs as a foreground service with this notification.
    override fun getForegroundInfo(): ForegroundInfo =
        ForegroundInfo(PushNotifier.SYNCING_NOTIFICATION, PushNotifier.syncing(applicationContext))
}
