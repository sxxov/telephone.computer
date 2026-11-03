package computer.telephone.connectors.push

import android.content.Context
import android.util.Log
import androidx.work.ForegroundInfo
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * The expedited job a push starts when this build compares expedited work,
 * or when a foreground service may not start (plan064 M0).
 */
class PushFetchWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    companion object {
        const val INPUT_NETWORK = "network"
        const val INPUT_RECEIVED_AT = "receivedAt"
        const val INPUT_SENT_NORMAL = "sentNormal"
    }

    override fun doWork(): Result {
        val network = inputData.getString(INPUT_NETWORK) ?: return Result.failure()
        return try {
            PushWork.run(applicationContext, network, inputData.getLong(INPUT_RECEIVED_AT, 0L), inputData.getBoolean(INPUT_SENT_NORMAL, false))
            Result.success()
        } catch (failure: Exception) {
            // The next push runs a new pass from the same cursor; nothing is retried here.
            Log.e(PushWork.TAG, "push.pass_failed host=work error=${failure.javaClass.simpleName}")
            Result.failure()
        }
    }

    // Before Android 12 an expedited job runs as a foreground service with this notification.
    override fun getForegroundInfo(): ForegroundInfo =
        ForegroundInfo(PushNotifier.FETCHING_NOTIFICATION, PushNotifier.fetching(applicationContext))
}
