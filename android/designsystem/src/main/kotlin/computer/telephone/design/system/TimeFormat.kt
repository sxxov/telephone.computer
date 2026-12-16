package computer.telephone.design.system

import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// rememberTimeFormat is how a message's time reads: the hour and minute in zone, in the locale's order, on the 12- or
// 24-hour clock the device is set to, as the source app shows it. The timeline reads it in the device's locale and
// zone, and a board in pinned ones.
@Composable
fun rememberTimeFormat(
    locale: Locale = LocalConfiguration.current.locales[0],
    zone: ZoneId = ZoneId.systemDefault(),
): DateTimeFormatter {
    val hours24 = DateFormat.is24HourFormat(LocalContext.current)
    return remember(locale, zone, hours24) {
        val pattern = DateFormat.getBestDateTimePattern(locale, if (hours24) HOURS_24 else HOURS_12)
        DateTimeFormatter.ofPattern(pattern, locale).withZone(zone)
    }
}

private const val HOURS_24 = "Hm"
private const val HOURS_12 = "hm"
