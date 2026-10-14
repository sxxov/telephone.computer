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
import computer.telephone.connectors.ConnectorRuntimes
import org.json.JSONObject

/**
 * One push notification pass (plan064 M0): hold the network's connector
 * runtime, let Go wait for the source to deliver, post what arrived and keep
 * the cursor. Logs carry ids, counts and durations only.
 */
internal object PushWork {
    const val TAG = "TelephonePush"
    // Inside Go's 50 s bound, a short service's 3 minutes and an expedited job's guaranteed minute.
    private const val PASS_TIMEOUT_MS = 45_000L
    private val locks = mapOf("whatsapp" to Any(), "facebook_messenger" to Any(), "instagram" to Any())

    /** Runs a pass; passes of one network run one at a time so each reads the previous cursor. */
    fun run(context: Context, network: String, receivedAt: Long) {
        val lock = locks[network] ?: return
        synchronized(lock) {
            val handle = ConnectorRuntimes.acquire(context.applicationContext, network, ConnectorRuntimes.Holder.PUSH)
            try {
                val connectionId = handle.identity.getString("connectionId")
                val opened = SystemClock.elapsedRealtime()
                val batch = JSONObject(
                    handle.runtime.takePushNotifications(PushState.cursor(context, network, connectionId), PASS_TIMEOUT_MS),
                )
                val posted = PushNotifier.post(context, batch)
                PushState.setCursor(context, network, connectionId, batch.getString("cursor"))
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
     * or when the system refuses, an expedited job runs it.
     */
    fun start(context: Context, network: String, highPriority: Boolean, receivedAt: Long) {
        val mechanism = mechanism(context)
        if (mechanism != "expedited-work" && highPriority) {
            val intent = Intent(context, PushFetchService::class.java)
                .putExtra(PushFetchService.EXTRA_NETWORK, network)
                .putExtra(PushFetchService.EXTRA_RECEIVED_AT, receivedAt)
            try {
                ContextCompat.startForegroundService(context, intent)
                Log.i(TAG, "push.started host=$mechanism")
                return
            } catch (refused: IllegalStateException) {
                // ForegroundServiceStartNotAllowedException (Android 12+) is an IllegalStateException.
                Log.w(TAG, "push.service_refused host=$mechanism")
            }
        }
        enqueue(context, network, receivedAt)
        Log.i(TAG, "push.started host=expedited-work")
    }

    private fun enqueue(context: Context, network: String, receivedAt: Long) {
        val request = OneTimeWorkRequest.Builder(PushFetchWorker::class.java)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInputData(
                Data.Builder()
                    .putString(PushFetchWorker.INPUT_NETWORK, network)
                    .putLong(PushFetchWorker.INPUT_RECEIVED_AT, receivedAt)
                    .build(),
            )
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork("push-$network", ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }
}
