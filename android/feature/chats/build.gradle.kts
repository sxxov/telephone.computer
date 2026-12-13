// Chats: the list of chats, every network merged (RFC 6.3).
plugins {
    id("telephone.android.feature")
}

dependencies {
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}
