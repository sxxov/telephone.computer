// The Kotlin plugin is declared here, at core-client's version, so the Android plugin's built-in Kotlin and core-client
// share one Kotlin Gradle plugin. The NDK and the API level come from mise.toml's [env], where the bind reads them too.
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.jvm) apply false
}

android {
    namespace = "computer.telephone.corebinding"
    compileSdk = 36
    // The NDK the core is bound with, which also strips libgojni.so when an APK is packaged.
    ndkVersion = providers.environmentVariable("ANDROID_NDK_VERSION").get()
    defaultConfig {
        minSdk = providers.environmentVariable("ANDROID_MIN_SDK").get().toInt()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    api(project(":core-client"))
    api(files("../../.build/core/core.aar"))
    implementation(libs.kotlinx.coroutines.core)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.junit4)
    androidTestImplementation(libs.kotlinx.coroutines.test)
    androidTestImplementation(libs.turbine)
}
