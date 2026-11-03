package computer.telephone.feature.sample

// Platform checks in a feature module, at each mark. A comment or a string may still say Build.VERSION.SDK_INT.
fun platform(): String {
    if (Build.VERSION.SDK_INT >= 31) return "new" // want "^PlatformCheck: Build.VERSION checks the platform"
    if (android.os.Build.VERSION.SDK_INT >= 34) return "newer" // want "^PlatformCheck: android.os.Build.VERSION "
    val codes = Build.VERSION_CODES.S // want "^PlatformCheck: Build.VERSION_CODES "
    val model = Build.MODEL // want "^PlatformCheck: Build.MODEL "
    return "Build.MODEL"
}
