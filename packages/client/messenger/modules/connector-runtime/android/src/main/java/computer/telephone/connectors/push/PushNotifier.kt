package computer.telephone.connectors.push

import android.Manifest
import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Posts a push pass's notifications (plan064 M0): one per chat, tagged by its
 * chat key so a later pass replaces it. Default content is sender and
 * preview (C61); Android's lock screen settings decide what shows when
 * locked. Text goes only to the notification.
 */
internal object PushNotifier {
    private const val MESSAGES = "messages"
    private const val FETCHING = "fetching"
    private const val CHAT_NOTIFICATION = 1
    const val FETCHING_NOTIFICATION = 2

    private fun channels(context: Context) {
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(MESSAGES, NotificationManagerCompat.IMPORTANCE_HIGH)
                .setName("Messages").build(),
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

    private fun canPost(context: Context): Boolean =
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    private fun openApp(context: Context): PendingIntent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** Posts each chat of a notify.Batch; returns how many it posted. */
    fun post(context: Context, batch: JSONObject): Int {
        val chats = batch.getJSONArray("chats")
        if (chats.length() == 0 || !canPost(context)) return 0
        channels(context)
        val manager = NotificationManagerCompat.from(context)
        val me = Person.Builder().setName("You").build()
        for (index in 0 until chats.length()) {
            val chat = chats.getJSONObject(index)
            val group = chat.getBoolean("group")
            val style = NotificationCompat.MessagingStyle(me).setGroupConversation(group)
            if (group) style.setConversationTitle(chat.getString("title"))
            val lines = chat.getJSONArray("lines")
            for (at in 0 until lines.length()) {
                val line = lines.getJSONObject(at)
                val sender = Person.Builder().setName(line.getString("sender")).build()
                style.addMessage(line.getString("text"), line.getLong("sentAtMs"), sender)
            }
            val notification = NotificationCompat.Builder(context, MESSAGES)
                .setSmallIcon(context.applicationInfo.icon)
                .setStyle(style)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setContentIntent(openApp(context))
                .setAutoCancel(true)
                .build()
            try {
                manager.notify(chat.getString("chatKey"), CHAT_NOTIFICATION, notification)
            } catch (denied: SecurityException) {
                // The user revoked the permission between the check and the post.
                return index
            }
        }
        return chats.length()
    }
}
