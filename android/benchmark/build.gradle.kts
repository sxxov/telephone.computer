// The jank harness (RFC 9.3): Macrobenchmark's FrameTimingMetric over the app's benchmark build, whose harness
// activity plays the fake timeline stream into the conversation while this module scrolls it, raises the keyboard and
// puts it away, and opens and closes the reply sheet. `mise run test:android-jank` runs it on the device
// ANDROID_SERIAL names (tools/cmd/jank), with the runner's arguments, Macrobenchmark's on an emulator included.
plugins {
    id("telephone.android.benchmark")
}

android {
    namespace = "computer.telephone.benchmark"
    targetProjectPath = ":app"
}

dependencies {
    // The tags the conversation's parts carry, from the screen that sets them.
    implementation(project(":feature:conversation"))
    implementation(libs.benchmark.macro.junit4)
    implementation(libs.androidx.test.runner)
    implementation(libs.junit4)
}
