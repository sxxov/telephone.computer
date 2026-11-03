package computer.telephone.connectors.push

import android.app.Service
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.ServiceCompat
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The foreground service a high-priority push starts (plan064 M0). Its type
 * is `shortService` (about three minutes, no Play declaration) unless the
 * build compares `remoteMessaging` (plugins/android-push.cjs). Passes run one
 * at a time; the service stops when the last one ends or its time is up.
 */
class PushFetchService : Service() {
    companion object {
        const val EXTRA_NETWORK = "computer.telephone.push.network"
        const val EXTRA_RECEIVED_AT = "computer.telephone.push.receivedAt"
        const val EXTRA_SENT_NORMAL = "computer.telephone.push.sentNormal"
    }

    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A foreground service started with startForegroundService must call startForeground at once.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceCompat.startForeground(this, PushNotifier.FETCHING_NOTIFICATION, PushNotifier.fetching(this), serviceType())
        } else {
            startForeground(PushNotifier.FETCHING_NOTIFICATION, PushNotifier.fetching(this))
        }
        val network = intent?.getStringExtra(EXTRA_NETWORK)
        if (intent == null || network == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val receivedAt = intent.getLongExtra(EXTRA_RECEIVED_AT, 0L)
        val sentNormal = intent.getBooleanExtra(EXTRA_SENT_NORMAL, false)
        executor.execute {
            try {
                PushWork.run(applicationContext, network, receivedAt, sentNormal)
            } catch (failure: Exception) {
                Log.e(PushWork.TAG, "push.pass_failed host=service error=${failure.javaClass.simpleName}")
            } finally {
                mainHandler.post { stopSelf(startId) }
            }
        }
        return START_NOT_STICKY
    }

    private fun serviceType(): Int {
        val declared = packageManager.getServiceInfo(ComponentName(this, PushFetchService::class.java), 0).foregroundServiceType
        val remote = (declared and ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING) != 0
        return if (remote) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
    }

    // A short service that outlives its time is an ANR: stop at once (Android 14).
    override fun onTimeout(startId: Int) {
        Log.w(PushWork.TAG, "push.service_timeout")
        stopSelf()
    }

    // Android 15 calls this one for every timed-out type.
    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(PushWork.TAG, "push.service_timeout type=$fgsType")
        stopSelf()
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }
}
