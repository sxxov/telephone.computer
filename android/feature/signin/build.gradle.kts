// Sign in: the screen a signed-out app opens on, and Continue with Google through Credential Manager (slice 7 of
// plan/features/sign-in.md). The core runs the sign-in; this module draws it and hands over what the platform returns.
plugins {
    id("telephone.android.feature")
}

dependencies {
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services.auth)
    implementation(libs.google.googleid)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}
