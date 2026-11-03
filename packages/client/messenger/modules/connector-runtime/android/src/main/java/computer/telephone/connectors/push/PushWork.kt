package computer.telephone.connectors.push

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import computer.telephone.connectors.BackgroundSync
import computer.telephone.connectors.ConnectorRuntimes
import mobile.Mobile
import org.json.JSONObject

/**
 * Notification passes (plan064 M0, M4b): a push pass holds the network's
 * connector runtime and lets Go wait for the source to deliver; a live pass
 * reads what arrived on a connection that is already open. Both post what
 * arrived and keep the same cursor, one at a time per network, so a message
 * is notified once whichever pass sees it first. Logs carry ids, counts and
 * durations only.
 */
internal object PushWork {
    const val TAG = "TelephonePush"
    // Inside Go's 50 s bound, a short service's 3 minutes and an expedited job's guaranteed minute.
    private const val PASS_TIMEOUT_MS = 45_000L
    private val locks = mapOf("whatsapp" to Any(), "facebook_messenger" to Any(), "instagram" to Any())

    /**
     * Runs a push pass; passes of one network run one at a time so each reads
     * the previous cursor. However the pass ends, its outcome is counted.
     */
    fun run(context: Context, network: String, receivedAt: Long, sentNormal: Boolean) {
        val lock = locks[network] ?: return
        var outcome = Mobile.OutcomeFailed
        try {
            synchronized(lock) {
                val handle = ConnectorRuntimes.acquire(context.applicationContext, network, ConnectorRuntimes.Holder.PUSH)
                try {
                    // An unarmed connection starts where the runtime opened (Go), not now:
                    // what the source queued while the phone was away was sent before now.
                    val connectionId = handle.identity.getString("connectionId")
                    val opened = SystemClock.elapsedRealtime()
                    val batch = JSONObject(
                        handle.runtime.takePushNotifications(PushState.cursor(context, network, connectionId), PASS_TIMEOUT_MS),
                    )
                    val posted = PushNotifier.post(context, batch)
                    PushState.setCursor(context, network, connectionId, batch.getString("cursor"))
                    outcome = if (PushNotifier.inForeground()) Mobile.OutcomeForeground else batch.getString("outcome")
                    Log.i(
                        TAG,
                        "push.notified network=$network posted=$posted caughtUp=${batch.getBoolean("caughtUp")} " +
                            "more=${batch.getBoolean("more")} openMs=${opened - receivedAt} " +
                            "totalMs=${SystemClock.elapsedRealtime() - receivedAt}",
                    )
                } finally {
                    ConnectorRuntimes.release(network, ConnectorRuntimes.Holder.PUSH)
                }
            }
        } finally {
            Doorbells.ended(context, outcome, sentNormal)
        }
        // What the source delivered goes on to its groups in the background (M4b).
        BackgroundSync.schedule(context, network)
    }

    /**
     * Runs a live pass for messages stored while the connector is open (no
     * push); nothing when it is closed. The first pass of a connection only
     * arms its cursor.
     */
    fun runLive(context: Context, network: String) {
        val lock = locks[network] ?: return
        synchronized(lock) {
            val handle = ConnectorRuntimes.acquireOpen(network, ConnectorRuntimes.Holder.PUSH) ?: return
            try {
                val connectionId = handle.identity.getString("connectionId")
                val cursor = PushState.cursor(context, network, connectionId)
                if (cursor.isEmpty()) {
                    PushState.arm(context, network, handle)
                    return
                }
                val batch = JSONObject(handle.runtime.readNewNotifications(cursor))
                val posted = PushNotifier.post(context, batch)
                PushState.setCursor(context, network, connectionId, batch.getString("cursor"))
                if (batch.getJSONArray("chats").length() > 0) {
                    Log.i(TAG, "push.notified network=$network host=live posted=$posted more=${batch.getBoolean("more")}")
                    // In the background the process may be frozen before the window syncs, so a job runs it (M4b).
                    if (!PushNotifier.inForeground()) BackgroundSync.schedule(context, network)
                }
            } finally {
                ConnectorRuntimes.release(network, ConnectorRuntimes.Holder.PUSH)
            }
        }
    }

    /**
     * The mechanism this build compares (TELEPHONE_PUSH_WORK, plugins/android-push.cjs):
     * a foreground service, `short-service` (default) or `remote-messaging`, or `expedited-work`.
     */
    private fun mechanism(context: Context): String {
        val info = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
        return info.metaData?.getString("computer.telephone.push.work") ?: "short-service"
    }

    /**
     * Starts a pass for a push. A foreground service may start from the
     * background only for a message FCM delivered at high priority; otherwise,
     * or when the system refuses, an expedited job runs it. `sentNormal` is
     * whether FCM says the push was sent at normal priority, kept for the
     * pass's count (Doorbells).
     */
    fun start(context: Context, network: String, highPriority: Boolean, sentNormal: Boolean, receivedAt: Long) {
        val mechanism = mechanism(context)
        if (mechanism != "expedited-work" && highPriority) {
            val intent = Intent(context, PushFetchService::class.java)
                .putExtra(PushFetchService.EXTRA_NETWORK, network)
                .putExtra(PushFetchService.EXTRA_RECEIVED_AT, receivedAt)
                .putExtra(PushFetchService.EXTRA_SENT_NORMAL, sentNormal)
            try {
                ContextCompat.startForegroundService(context, intent)
                Log.i(TAG, "push.started host=$mechanism")
                return
            } catch (refused: IllegalStateException) {
                // ForegroundServiceStartNotAllowedException (Android 12+) is an IllegalStateException.
                Log.w(TAG, "push.service_refused host=$mechanism")
            }
        }
        enqueue(context, network, sentNormal, receivedAt)
        Log.i(TAG, "push.started host=expedited-work")
    }

    private fun enqueue(context: Context, network: String, sentNormal: Boolean, receivedAt: Long) {
        val request = OneTimeWorkRequest.Builder(PushFetchWorker::class.java)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInputData(
                Data.Builder()
                    .putString(PushFetchWorker.INPUT_NETWORK, network)
                    .putLong(PushFetchWorker.INPUT_RECEIVED_AT, receivedAt)
                    .putBoolean(PushFetchWorker.INPUT_SENT_NORMAL, sentNormal)
                    .build(),
            )
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork("push-$network", ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }
}
