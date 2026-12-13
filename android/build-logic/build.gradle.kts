plugins {
    `kotlin-dsl`
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

// The plugins the conventions apply. They are compile-only: the Android build's root puts them on the classpath once.
dependencies {
    compileOnly(libs.android.gradle.plugin)
    compileOnly(libs.kotlin.gradle.plugin)
    compileOnly(libs.compose.gradle.plugin)
    compileOnly(libs.roborazzi.gradle.plugin)
}

gradlePlugin {
    plugins {
        register("application") {
            id = "telephone.android.application"
            implementationClass = "ApplicationConvention"
        }
        register("library") {
            id = "telephone.android.library"
            implementationClass = "LibraryConvention"
        }
        register("compose") {
            id = "telephone.android.compose"
            implementationClass = "ComposeConvention"
        }
        register("feature") {
            id = "telephone.android.feature"
            implementationClass = "FeatureConvention"
        }
        register("benchmark") {
            id = "telephone.android.benchmark"
            implementationClass = "BenchmarkConvention"
        }
        register("journey") {
            id = "telephone.android.journey"
            implementationClass = "JourneyConvention"
        }
        register("preview-snapshots") {
            id = "telephone.android.preview-snapshots"
            implementationClass = "PreviewSnapshotsConvention"
        }
        register("jvm") {
            id = "telephone.jvm"
            implementationClass = "JvmConvention"
        }
        register("rule-set") {
            id = "telephone.lint.rule-set"
            implementationClass = "RuleSetConvention"
        }
    }
}
