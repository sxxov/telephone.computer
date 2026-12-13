// Conversation: one chat's timeline, its composer and the reply sheet (RFC 6.4).
plugins {
    id("telephone.android.feature")
}

dependencies {
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}
