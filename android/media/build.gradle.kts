plugins {
    id("telephone.android.library")
}

android {
    namespace = "computer.telephone.media"
}

androidComponents {
    onVariants { variant ->
        variant.androidTest?.sources?.assets?.addStaticSourceDirectory(
            "../../ios/Packages/Media/Tests/MediaTests/Fixtures",
        )
    }
}

dependencies {
    api(project(":core-client"))
    implementation(libs.kotlinx.coroutines.core)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.junit4)
}
