import com.android.build.api.dsl.TestExtension
import com.android.build.api.variant.TestAndroidComponentsExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure

// A Macrobenchmark module: a test APK that drives the app's benchmark build from its own process, as a person would,
// and reads the frames it drew (RFC 9.3). The app's benchmark build type is release, signed with the debug key and
// profileable; this module's build type of the same name runs against it, and no other variant is built.
class BenchmarkConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("com.android.test")
            extensions.configure<TestExtension> {
                configureAndroid(this)
                defaultConfig.targetSdk = compileSdk
                defaultConfig.testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
                buildTypes.create("benchmark") {
                    isDebuggable = true
                    signingConfig = signingConfigs.getByName("debug")
                    matchingFallbacks += "release"
                }
                experimentalProperties["android.experimental.self-instrumenting"] = true
            }
            extensions.configure<TestAndroidComponentsExtension> {
                beforeVariants { it.enable = it.buildType == "benchmark" }
            }
        }
}
