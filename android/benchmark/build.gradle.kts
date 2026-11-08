// The jank harness (RFC 9.3): Macrobenchmark's FrameTimingMetric over the app's benchmark build, whose harness
// activity plays a recorded timeline stream into the conversation while this module scrolls it, raises and drags the
// keyboard away, and opens and closes the reply sheet. `mise run test:android-jank` runs it on the device
// ANDROID_SERIAL names. On an emulator Macrobenchmark refuses to run unless told, and marks every result EMULATOR_:
// an emulator's frame times are relative, not a phone's. It is told only when ANDROID_SERIAL names an emulator, so on
// a phone every error it finds stands.
plugins {
    id("telephone.android.benchmark")
}

android {
    namespace = "computer.telephone.benchmark"
    targetProjectPath = ":app"
    defaultConfig {
        val serial = providers.environmentVariable("ANDROID_SERIAL").orNull.orEmpty()
        if (serial.startsWith("emulator-")) {
            testInstrumentationRunnerArguments["androidx.benchmark.suppressErrors"] = "EMULATOR"
        }
    }
}

dependencies {
    // The tags the conversation's parts carry, from the screen that sets them.
    implementation(project(":feature:conversation"))
    implementation(libs.benchmark.macro.junit4)
    implementation(libs.androidx.test.runner)
    implementation(libs.junit4)
}
