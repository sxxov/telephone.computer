// Linking: the same few screens for every network, over the core's link steps (RFC 5.3, 6.3).
plugins {
    id("telephone.android.feature")
}

dependencies {
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}
