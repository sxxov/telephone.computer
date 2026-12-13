// The app's device journeys (RFC 9.1, L6): a person's paths through the app's debug build, driven from this module's
// own process with UiAutomator. `mise run test:android-journey` runs them on the device ANDROID_SERIAL names, over a
// fresh install that holds the fake inbox (tools/cmd/journey).
plugins {
    id("telephone.android.journey")
}

android {
    namespace = "computer.telephone.journeys"
    targetProjectPath = ":app"
}

dependencies {
    // The tags the conversation's parts carry, from the screen that sets them.
    implementation(project(":feature:conversation"))
    implementation(libs.androidx.test.runner)
    implementation(libs.androidx.test.uiautomator)
    implementation(libs.junit4)
}
