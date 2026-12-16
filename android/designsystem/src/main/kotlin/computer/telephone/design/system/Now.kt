package computer.telephone.design.system

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.time.Clock
import java.time.ZonedDateTime

// rememberNow is the moment a list says its times from, in the device's zone: read when it is first drawn, and again
// when the date changes at midnight, or the clock or the zone is set, so a time reads "Yesterday" from the new day's
// first minute, as iOS's .NSCalendarDayChanged does. The system sends these broadcasts to any receiver, exported or
// not. clock is the system's, in its zone; a test passes one it moves.
@Composable
fun rememberNow(clock: Clock = Clock.systemDefaultZone()): ZonedDateTime {
    val context = LocalContext.current
    var now by remember(clock) { mutableStateOf(ZonedDateTime.now(clock)) }
    DisposableEffect(context, clock) {
        val receiver =
            object : BroadcastReceiver() {
                override fun onReceive(
                    context: Context,
                    intent: Intent,
                ) {
                    now = ZonedDateTime.now(clock)
                }
            }
        val changes =
            IntentFilter().apply {
                addAction(Intent.ACTION_DATE_CHANGED)
                addAction(Intent.ACTION_TIME_CHANGED)
                addAction(Intent.ACTION_TIMEZONE_CHANGED)
            }
        context.registerReceiver(receiver, changes)
        onDispose { context.unregisterReceiver(receiver) }
    }
    return now
}
