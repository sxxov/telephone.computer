// core-binding is core-client's transport over the bound Go core: core.aar, which `mise run build:core:android` writes
// into .build/core. `mise run test:core-binding:android` proves the binding on a device; the app links it.
plugins {
    id("telephone.android.library")
}

android {
    namespace = "computer.telephone.core.binding"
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
