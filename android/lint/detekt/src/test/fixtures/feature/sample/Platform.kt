package computer.telephone.feature.sample

import android.os.* // want "^PlatformCheck: import android.os.\* checks the platform"
import android.os.Build // want "^PlatformCheck: import android.os.Build "
import android.os.Build as Device // want "^PlatformCheck: import android.os.Build as Device "
import android.os.Build.VERSION // want "^PlatformCheck: import android.os.Build.VERSION "
import android.os.Build.VERSION.SDK_INT // want "^PlatformCheck: import android.os.Build.VERSION.SDK_INT "
import android.os.Bundle
import androidx.core.os.BuildCompat // want "^PlatformCheck: import androidx.core.os.BuildCompat "

// Platform checks in a feature module, at each mark. A comment or a string may still say Build.VERSION.SDK_INT.
@RequiresApi(S) // want "^PlatformCheck: @RequiresApi\(S\) checks the platform"
fun showPlatform(): String {
    if (Build.VERSION.SDK_INT >= S) return "new" // want "^PlatformCheck: Build.VERSION checks the platform"
    if (android.os.Build.VERSION.SDK_INT >= UPSIDE_DOWN_CAKE) return "newer" // want "^PlatformCheck: android.os.Build.VERSION "
    if (SDK_INT >= TIRAMISU) return "imported" // want "^PlatformCheck: SDK_INT "
    if (VERSION.SDK_INT >= S_V2) return "nested" // want "^PlatformCheck: SDK_INT "
    if (Device.VERSION.SDK_INT >= R) return "renamed" // want "^PlatformCheck: SDK_INT "
    if (BuildCompat.isAtLeastV()) return "compat" // want "^PlatformCheck: BuildCompat.isAtLeastV\(\) "
    val codes = Build.VERSION_CODES.S // want "^PlatformCheck: Build.VERSION_CODES "
    val model = Build.MODEL // want "^PlatformCheck: Build.MODEL "
    return "Build.MODEL"
}

@TargetApi(S) // want "^PlatformCheck: @TargetApi\(S\) "
fun showOlder(state: Bundle) = state
