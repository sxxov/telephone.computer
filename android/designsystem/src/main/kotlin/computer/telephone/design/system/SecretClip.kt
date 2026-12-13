package computer.telephone.design.system

import android.content.ClipData
import android.content.ClipDescription
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.ui.platform.ClipEntry

// makeSecretClip makes a clip of a secret, such as a link's pairing code, marked sensitive so the system's copy
// preview and keyboard suggestions never show it. The mark arrived in Android 13; before it the system shows no copy
// preview to hide it from.
fun makeSecretClip(
    label: String,
    secret: String,
): ClipEntry {
    val clip = ClipData.newPlainText(label, secret)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    }
    return ClipEntry(clip)
}
