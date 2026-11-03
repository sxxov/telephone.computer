package computer.telephone.connectors.push

import android.content.Context
import android.util.Log
import mobile.Mobile

/**
 * Counts source pushes (doorbells) and how each one's pass ended, so the
 * share that wakes the phone for something no notification should show can
 * be read off the device. Without Apple's notification-filtering entitlement
 * every iOS push must show something, and that share decides whether to ask
 * for it (RFC §5.8). Go owns every outcome's name (notify.Outcome, and the
 * two the app names, Mobile.OutcomeForeground and Mobile.OutcomeFailed); this
 * adds what only the app sees. Counts live in the app's private preferences,
 * which the backup rules exclude (C102), and every count logs all the totals:
 * `adb logcat -d -s TelephonePush:I | grep push.doorbells | tail -1`. Names
 * and counts only, never an id or content.
 */
internal object Doorbells {
    private const val PREFERENCES = "telephone-computer-doorbells"

    /** Every source push. Received minus the outcomes is passes that never ended (killed, or never run). */
    private const val RECEIVED = "received"

    /** FCM delivered at normal priority a push sent at high: it lowers apps whose pushes show nothing. */
    private const val DOWNGRADED = "downgraded"

    /** A push for a registration this phone no longer holds: no pass runs. */
    private const val UNREGISTERED = "unregistered"

    /** A name Go does not know (Mobile.knownOutcome): a preference key never takes any other string. */
    private const val UNKNOWN = "unknown"

    /** Suffix of an outcome whose push FCM says was sent at normal priority. */
    private const val SENT_NORMAL = ".sent_normal"

    fun received(context: Context, sentHigh: Boolean, deliveredHigh: Boolean, registered: Boolean) {
        count(context, buildList {
            add(RECEIVED)
            if (sentHigh && !deliveredHigh) add(DOWNGRADED)
            if (!registered) add(UNREGISTERED)
        })
    }

    fun ended(context: Context, outcome: String, sentNormal: Boolean) {
        val known = outcome.takeIf { Mobile.knownOutcome(it) } ?: UNKNOWN
        count(context, if (sentNormal) listOf(known, known + SENT_NORMAL) else listOf(known))
    }

    private fun count(context: Context, keys: List<String>) {
        val totals = synchronized(this) {
            val stored = context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            val editor = stored.edit()
            for (key in keys) editor.putInt(key, stored.getInt(key, 0) + 1)
            editor.commit()
            stored.all.toSortedMap().entries.joinToString(" ") { (key, value) -> "$key=$value" }
        }
        Log.i(PushWork.TAG, "push.doorbells $totals")
    }
}
