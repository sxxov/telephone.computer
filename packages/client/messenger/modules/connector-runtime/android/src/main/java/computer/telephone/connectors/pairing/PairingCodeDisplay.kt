package computer.telephone.connectors.pairing

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AppOpsManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import computer.telephone.connectors.R
import org.json.JSONObject

/**
 * Keeps WhatsApp's pairing code in view while the person is in WhatsApp (plan064 M11, C127,
 * contracts/native/pairing.ts). "Open WhatsApp" opens [PairingCodeActivity], which opens WhatsApp
 * and enters picture-in-picture as it leaves, so the code floats over WhatsApp. Where that is
 * unavailable, or did not happen, an ongoing notification shows the code instead; its lock screen
 * version hides it. Both versions use the monochrome `ic_stat_pairing` small icon, which the status
 * bar tints itself (NU-14).
 *
 * The code lives in this object's memory and in the views that draw it. It is never written,
 * logged, put in an intent or sent anywhere; log lines are fixed strings.
 */
internal object PairingCodeDisplay {
    const val WHATSAPP = "com.whatsapp"
    private const val TAG = "PairingCode"
    private const val CHANNEL = "pairing_code"
    // PushNotifier uses 1 to 3.
    private const val NOTIFICATION_ID = 4

    /** The code on display and the instant its countdown ends (epoch milliseconds). */
    class Code(val value: String, val expiresAt: Long)

    /** The pairing window, told when the code changes or ends; it may be called from any thread. */
    interface Window {
        fun codeChanged(shown: Code?, endedBecause: String?)
    }

    @Volatile private var current: Code? = null
    @Volatile private var window: Window? = null
    // From "Open WhatsApp" until the window closes: the app leaving the screen is expected then.
    @Volatile private var windowOpening = false
    @Volatile private var notified = false

    fun code(): Code? = current

    fun attach(attached: Window?) {
        window = attached
    }

    /** Answers one of the pairing platform calls with its encoded response. */
    fun call(context: Context, activity: Activity?, method: String, request: String): String =
        when (method) {
            "showPairingCode" -> {
                val shown = JSONObject(request)
                val presentation = show(context, shown.getString("code"), shown.getLong("expiresAt"))
                JSONObject().put("presentation", presentation).toString()
            }
            "endPairingCode" ->
                JSONObject().put("ended", end(context, JSONObject(request).getString("reason"))).toString()
            "openWhatsApp" -> JSONObject().put("opened", openWhatsApp(context, activity)).toString()
            else -> throw IllegalArgumentException("Unsupported platform call")
        }

    /** Where the code can be seen: the window that opens with WhatsApp, the notification, or nowhere. */
    private fun show(context: Context, value: String, expiresAt: Long): String {
        current = Code(value, expiresAt)
        window?.codeChanged(current, null)
        // A notification already up shows the new code.
        if (notified) postNotification(context)
        val presentation =
            when {
                pictureInPictureAvailable(context) -> "picture_in_picture"
                canPost(context) -> "notification"
                else -> "none"
            }
        Log.i(TAG, "pairing.shown presentation=$presentation")
        return presentation
    }

    private fun end(context: Context, reason: String): Boolean {
        val shown = current != null
        current = null
        windowOpening = false
        cancelNotification(context)
        window?.codeChanged(null, reason)
        if (shown) Log.i(TAG, "pairing.ended reason=$reason")
        return shown
    }

    /**
     * Opens WhatsApp's launch intent and nothing inside it. With a code on display and
     * picture-in-picture available, the pairing window opens it, so the window is what leaves
     * for WhatsApp and enters picture-in-picture.
     */
    private fun openWhatsApp(context: Context, from: Activity?): Boolean {
        val launch = context.packageManager.getLaunchIntentForPackage(WHATSAPP) ?: return false
        val host: Context = from ?: context
        if (current != null && pictureInPictureAvailable(context)) {
            windowOpening = true
            host.startActivity(Intent(context, PairingCodeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } else {
            host.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        return true
    }

    /** The app left the screen with a code issued and no window to show it: the notification does. */
    fun appLeft(context: Context) {
        if (current != null && !windowOpening) postNotification(context)
    }

    /** The app is back on screen, where its own screen shows the code. */
    fun appReturned(context: Context) {
        cancelNotification(context)
        window?.codeChanged(current, "returned")
    }

    /** The pairing window stopped without entering picture-in-picture: the notification takes over. */
    fun windowStopped(context: Context) {
        windowOpening = false
        if (current != null) postNotification(context)
    }

    fun windowClosed() {
        windowOpening = false
    }

    private fun pictureInPictureAvailable(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return false
        // The person can turn picture-in-picture off for this app in Settings.
        val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        @Suppress("DEPRECATION")
        return ops.checkOpNoThrow(AppOpsManager.OPSTR_PICTURE_IN_PICTURE, Process.myUid(), context.packageName) ==
            AppOpsManager.MODE_ALLOWED
    }

    private fun canPost(context: Context): Boolean =
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    private fun openApp(context: Context): PendingIntent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    @SuppressLint("MissingPermission")
    private fun postNotification(context: Context) {
        val code = current ?: return
        if (!canPost(context)) return
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName("WhatsApp link code").build(),
        )
        // A locked phone that hides sensitive content shows this version, without the code.
        val hidden =
            NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_pairing)
                .setContentTitle("telephone.computer")
                .setContentText("Unlock to see your WhatsApp link code")
                .build()
        val remaining = maxOf(1L, code.expiresAt - System.currentTimeMillis())
        val notification =
            NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_pairing)
                .setContentTitle(code.value)
                .setContentText("Tap Link with phone number instead")
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(hidden)
                // The time left, counting down to the end of the code's display bound.
                .setWhen(code.expiresAt)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setTimeoutAfter(remaining)
                .setContentIntent(openApp(context))
                .build()
        manager.notify(NOTIFICATION_ID, notification)
        notified = true
        Log.i(TAG, "pairing.notified")
    }

    private fun cancelNotification(context: Context) {
        if (!notified) return
        notified = false
        NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    }
}
