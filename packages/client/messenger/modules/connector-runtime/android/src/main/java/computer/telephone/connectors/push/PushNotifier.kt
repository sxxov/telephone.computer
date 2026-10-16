package computer.telephone.connectors.push

import android.Manifest
import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Posts a pass's notifications (plan064 M0, M4b): one per chat, tagged by its
 * chat key, so a later pass adds its lines to the chat's notification and a
 * tap opens that chat. Default content is sender and preview (C61); with
 * previews off a notification says only how many messages came. Android's
 * lock screen setting decides between that and the public version. Text goes
 * only to the notification.
 */
internal object PushNotifier {
    private const val MESSAGES = "messages"
    private const val FETCHING = "fetching"
    private const val CHAT_NOTIFICATION = 1
    const val FETCHING_NOTIFICATION = 2
    const val SYNCING_NOTIFICATION = 3
    // As many lines as Go's notify.MaxPerChat sends; Android's messaging style shows about this many.
    private const val MAX_LINES = 6
    // The app's deep link scheme, written by plugins/android-push.cjs from app.config.ts.
    private const val SCHEME_METADATA = "computer.telephone.push.scheme"
    private const val COUNT_EXTRA = "computer.telephone.push.count"

    private fun channels(context: Context) {
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            // High importance is a heads-up with the default sound; vibration is off unless the channel asks (C123).
            // Android keeps a channel's settings from its first creation, so an install made before this call
            // keeps its channel as it was until the owner changes it in the phone's settings.
            NotificationChannelCompat.Builder(MESSAGES, NotificationManagerCompat.IMPORTANCE_HIGH)
                .setName("Messages").setVibrationEnabled(true).build(),
        )
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(FETCHING, NotificationManagerCompat.IMPORTANCE_MIN)
                .setName("Checking for messages").build(),
        )
    }

    /** The foreground service's own notification while a pass runs. */
    fun fetching(context: Context): Notification {
        channels(context)
        return NotificationCompat.Builder(context, FETCHING)
            .setSmallIcon(context.applicationInfo.icon)
            .setContentTitle("Checking for messages")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setSilent(true)
            .build()
    }

    /** A background sync run's own notification, before Android 12 only (M4b). */
    fun syncing(context: Context): Notification {
        channels(context)
        return NotificationCompat.Builder(context, FETCHING)
            .setSmallIcon(context.applicationInfo.icon)
            .setContentTitle("Syncing chats")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setSilent(true)
            .build()
    }

    private fun canPost(context: Context): Boolean =
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    /** Whether the app is on screen: a running foreground service alone does not count. */
    fun inForeground(): Boolean {
        val state = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(state)
        return state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    /** Opens the chat: `<scheme>://chats/<chatKey>?network=<network>`, the app's route for it. */
    private fun openChat(context: Context, network: String, chatKey: String): PendingIntent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        val info = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
        val scheme = info.metaData?.getString(SCHEME_METADATA)
        if (scheme != null) {
            launch.action = Intent.ACTION_VIEW
            launch.data = Uri.Builder().scheme(scheme).authority("chats").appendPath(chatKey)
                .appendQueryParameter("network", network).build()
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        // One request code per chat, so each notification keeps its own target.
        return PendingIntent.getActivity(
            context, chatKey.hashCode(), launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    /** The chat's messages: those already in its notification, then this pass's, newest kept. */
    private fun messaging(chat: JSONObject, previous: Notification?): NotificationCompat.MessagingStyle {
        val style = previous?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it) }
            ?: NotificationCompat.MessagingStyle(Person.Builder().setName("You").build())
        val group = chat.getBoolean("group")
        style.setGroupConversation(group)
        if (group) style.setConversationTitle(chat.getString("title"))
        val lines = chat.getJSONArray("lines")
        for (at in 0 until lines.length()) {
            val line = lines.getJSONObject(at)
            val text = line.getString("text")
            val sentAt = line.getLong("sentAtMs")
            val sender = line.getString("sender")
            // A pass repeated after a crash adds nothing twice.
            val shown = style.messages.any {
                it.timestamp == sentAt && it.text?.toString() == text && it.person?.name?.toString() == sender
            }
            if (!shown) style.addMessage(text, sentAt, Person.Builder().setName(sender).build())
        }
        while (style.messages.size > MAX_LINES) style.messages.removeAt(0)
        return style
    }

    private fun build(
        context: Context,
        network: String,
        chat: JSONObject,
        previous: Notification?,
        previews: Boolean,
    ): Notification {
        val chatKey = chat.getString("chatKey")
        val hidden = NotificationCompat.Builder(context, MESSAGES)
            .setSmallIcon(context.applicationInfo.icon)
            .setContentTitle("New message")
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .build()
        val builder = NotificationCompat.Builder(context, MESSAGES)
            .setSmallIcon(context.applicationInfo.icon)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setContentIntent(openChat(context, network, chatKey))
            .setAutoCancel(true)
            // A locked phone that hides sensitive content shows only "New message".
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden)
        if (previews) return builder.setStyle(messaging(chat, previous)).build()
        // Previews off (C61): no sender, no text, only a count.
        val count = (previous?.extras?.getInt(COUNT_EXTRA, 0) ?: 0) + chat.getJSONArray("lines").length()
        return builder
            .setContentTitle(if (count == 1) "New message" else "$count new messages")
            .addExtras(Bundle().apply { putInt(COUNT_EXTRA, count) })
            .build()
    }

    /**
     * Posts each chat of a notify.Batch, except the chat the user is reading;
     * returns how many it posted. While the app is on screen, other chats
     * still notify with sound and vibration (C123).
     */
    fun post(context: Context, batch: JSONObject): Int {
        val chats = batch.getJSONArray("chats")
        if (chats.length() == 0 || !canPost(context)) return 0
        channels(context)
        val network = batch.getString("network")
        val previews = PushState.previews(context)
        val reading = if (inForeground()) PushState.focused() else null
        val active = context.getSystemService(NotificationManager::class.java).activeNotifications
            .filter { it.id == CHAT_NOTIFICATION && it.tag != null }
            .associate { it.tag to it.notification }
        val manager = NotificationManagerCompat.from(context)
        var posted = 0
        for (index in 0 until chats.length()) {
            val chat = chats.getJSONObject(index)
            val chatKey = chat.getString("chatKey")
            if (chatKey == reading) continue
            val notification = build(context, network, chat, active[chatKey], previews)
            try {
                manager.notify(chatKey, CHAT_NOTIFICATION, notification)
            } catch (denied: SecurityException) {
                // The user revoked the permission between the check and the post.
                return posted
            }
            posted += 1
        }
        return posted
    }

    /** Removes the chat's notification: the user opened the chat. */
    fun cancel(context: Context, chatKey: String) {
        NotificationManagerCompat.from(context).cancel(chatKey, CHAT_NOTIFICATION)
    }
}
