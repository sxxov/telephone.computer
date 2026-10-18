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
 * Keeps WhatsApp's pairing guide and code in view while the person is in WhatsApp (plan064 M11,
 * DR-04, C127, C137, contracts/native/pairing.ts). Opening the pairing page starts
 * [PairingCodeActivity], a picture-in-picture slideshow of the steps to take in WhatsApp that ends in
 * the code ([PairingGuide]); it floats over the app and then over WhatsApp. Where picture-in-picture
 * is unavailable, or the system refused it, an ongoing notification shows the code instead; its lock
 * screen version hides it. Both versions use the monochrome `ic_stat_pairing` small icon, which the
 * status bar tints itself (NU-14).
 *
 * This object holds the attempt's state for the process: the code, the slideshow's step and how the
 * window stands. The window draws it and sends Back, Next and Return to app here; every change is
 * mirrored to the app as `onPairingGuideChange`. The code lives in this object's memory and in the
 * views that draw it. It is never written, logged, put in an intent or sent anywhere; log lines are
 * fixed strings.
 */
internal object PairingCodeDisplay {
    const val WHATSAPP = "com.whatsapp"
    private const val TAG = "PairingCode"
    private const val CHANNEL = "pairing_code"
    // PushNotifier uses 1 to 3.
    private const val NOTIFICATION_ID = 4

    /** The code on display and the instant its countdown ends (epoch milliseconds). */
    class Code(val value: String, val expiresAt: Long)

    /** The pairing window, told when the state it draws changed or must go; it may be called from any thread. */
    interface Window {
        fun changed()

        fun close()
    }

    @Volatile private var current: Code? = null
    // The slideshow of the attempt; null when none is under way.
    private var guide: PairingGuide? = null
    // The window that is started, to be told of changes. It is cleared when it is destroyed or closed from here.
    private var window: Window? = null
    // The window was launched and has not gone: the app leaving the screen is expected then.
    private var windowOpen = false
    // The window is in picture-in-picture.
    private var windowUp = false
    // The system refused picture-in-picture for this attempt: the notification covers the code.
    private var windowRefused = false
    // Continue in WhatsApp came before the window was up: it opens WhatsApp as soon as it is.
    private var openAfterEnter = false
    private var appForeground = true
    @Volatile private var notified = false
    /** Hands the app the slideshow's state as JSON; set by the module while it lives. */
    @Volatile var mirror: ((String) -> Unit)? = null

    @Synchronized fun code(): Code? = current

    @Synchronized fun guide(): PairingGuide? = guide

    /** Answers one of the pairing platform calls with its encoded response. */
    fun call(context: Context, activity: Activity?, method: String, request: String): String =
        when (method) {
            "startPairingGuide" -> JSONObject().put("presentation", startGuide(context, activity)).toString()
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

    /** Where the code can be seen: the guide window, the notification, or nowhere. */
    @Synchronized
    private fun presentation(context: Context): String =
        when {
            guide != null && pictureInPictureAvailable(context) && !windowRefused -> "picture_in_picture"
            canPost(context) -> "notification"
            else -> "none"
        }

    /**
     * The pairing page opened, before any code exists: the slideshow starts at step 1 and its window
     * opens at once (it enters picture-in-picture as soon as it resumes), over the page. A page that
     * opens again while the window is up starts the slideshow over in it.
     */
    @Synchronized
    private fun startGuide(context: Context, from: Activity?): String {
        guide = PairingGuide()
        windowRefused = false
        openAfterEnter = false
        val presentation = presentation(context)
        if (presentation == "picture_in_picture") {
            if (windowOpen) window?.changed() else launchWindow(context, from)
        }
        publish()
        Log.i(TAG, "pairing.guided presentation=$presentation")
        return presentation
    }

    private fun launchWindow(context: Context, from: Activity?) {
        val host: Context = from ?: context
        host.startActivity(Intent(context, PairingCodeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        windowOpen = true
    }

    @Synchronized
    private fun show(context: Context, value: String, expiresAt: Long): String {
        current = Code(value, expiresAt)
        window?.changed()
        // A notification already up shows the new code, and a code that arrives after the app left, with no window, needs one.
        if (notified || (!appForeground && !windowOpen)) postNotification(context)
        val presentation = presentation(context)
        Log.i(TAG, "pairing.shown presentation=$presentation")
        return presentation
    }

    /**
     * The attempt ended. With the app away and the window up, an answer from WhatsApp (`linked`,
     * `expired`, `failed`) stays in the window, which offers Return to app; every other end, and any end
     * with the app in front, closes it.
     */
    @Synchronized
    private fun end(context: Context, reason: String): Boolean {
        val had = current != null || guide != null
        current = null
        cancelNotification(context)
        val held = guide
        if (held != null && windowUp && !appForeground && reason in PairingGuide.RESULTS) {
            guide = held.ended(reason)
            window?.changed()
            publish()
        } else {
            guide = null
            openAfterEnter = false
            closeWindow()
        }
        if (had) Log.i(TAG, "pairing.ended reason=$reason")
        return had
    }

    // Closes the window from here. It is let go at once, so that a window opened right after (a new code
    // after "Get a new code") is not mistaken for it when this one is destroyed.
    private fun closeWindow() {
        windowOpen = false
        windowUp = false
        window?.close()
        window = null
    }

    /**
     * Opens WhatsApp's launch intent and nothing inside it, and moves the slideshow on from step 1.
     * With the window up it is the app that leaves and the window stays over WhatsApp. A window that
     * is not up yet, or was closed, comes first and opens WhatsApp once it is in picture-in-picture.
     */
    @Synchronized
    private fun openWhatsApp(context: Context, from: Activity?): Boolean {
        val launch = context.packageManager.getLaunchIntentForPackage(WHATSAPP) ?: return false
        val host: Context = from ?: context
        val held = guide
        when {
            held == null || windowRefused || (!windowOpen && !pictureInPictureAvailable(context)) ->
                host.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            windowUp -> {
                host.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                moved(held.opened())
            }
            else -> {
                openAfterEnter = true
                if (!windowOpen) launchWindow(context, from)
            }
        }
        return true
    }

    /** Back or Next in the window. */
    @Synchronized
    fun move(forward: Boolean) {
        val held = guide ?: return
        moved(if (forward) held.next() else held.back())
    }

    private fun moved(next: PairingGuide) {
        guide = next
        window?.changed()
        publish()
    }

    /** The code's countdown ran out while the window showed it: the window says so, with Return to app. */
    @Synchronized
    fun codeExpired() {
        val held = guide ?: return
        if (held.result != null) return
        current = null
        moved(held.ended("expired"))
    }

    /** The window is in picture-in-picture. */
    @Synchronized
    fun windowEntered(entered: Window, from: Activity) {
        if (window !== entered) return
        windowUp = true
        windowRefused = false
        if (openAfterEnter) {
            openAfterEnter = false
            val launch = from.packageManager.getLaunchIntentForPackage(WHATSAPP)
            val held = guide
            if (launch != null && held != null) {
                from.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                guide = held.opened()
            }
        }
        entered.changed()
        publish()
    }

    /** The window started, to be told of changes. */
    @Synchronized
    fun attach(started: Window) {
        window = started
    }

    /** The system would not enter picture-in-picture: the notification covers the code. */
    @Synchronized
    fun enterRefused(refused: Window) {
        if (window !== refused) return
        windowOpen = false
        windowUp = false
        windowRefused = true
        openAfterEnter = false
        window = null
        publish()
    }

    /** The app left the screen with a code issued and no window to show it: the notification does. */
    @Synchronized
    fun appLeft(context: Context) {
        appForeground = false
        if (current != null && !windowOpen) postNotification(context)
    }

    /** The app is back on screen, where its own screen shows the code. An answer left in the window has been seen. */
    @Synchronized
    fun appReturned(context: Context) {
        appForeground = true
        cancelNotification(context)
        if (guide?.result != null) {
            guide = null
            closeWindow()
        }
    }

    /** The window stopped without entering picture-in-picture: the notification takes over. */
    @Synchronized
    fun windowStopped(context: Context, stopped: Window) {
        if (window !== stopped) return
        windowOpen = false
        windowUp = false
        openAfterEnter = false
        window = null
        if (current != null) postNotification(context)
        publish()
    }

    /** The window was destroyed: closed by the person, left for the app, or finished from here. */
    @Synchronized
    fun windowDestroyed(gone: Window) {
        // A window closed from here was let go already, and a newer one may have taken its place.
        if (window !== gone) return
        window = null
        windowOpen = false
        windowUp = false
        // Closed in the middle of the slideshow, the attempt goes on: Continue in WhatsApp opens it again.
        if (guide?.result != null) guide = null
        publish()
    }

    // The slideshow's state to the app; nothing once there is no attempt.
    private fun publish() {
        val held = guide ?: return
        mirror?.invoke(
            JSONObject().put("step", held.step).put("open", windowOpen).put("result", held.result ?: JSONObject.NULL).toString(),
        )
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
