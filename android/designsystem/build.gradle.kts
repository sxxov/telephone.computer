// designsystem is how the app looks (RFC 6.5): the theme, and later the generated tokens and about 20 components.
// Feature modules draw only through it and the system's components.
plugins {
    id("telephone.android.library")
    id("telephone.android.compose")
}

android {
    namespace = "computer.telephone.designsystem"
}
