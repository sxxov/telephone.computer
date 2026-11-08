import com.android.build.api.dsl.TestExtension
import com.android.build.api.variant.BuildConfigField
import com.android.build.api.variant.TestAndroidComponentsExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure

// A Macrobenchmark module: a test APK that drives the app's benchmark build from its own process, as a person would,
// and reads the frames it drew (RFC 9.3). The app's benchmark build type is release, signed with the debug key and
// profileable; this module's build type of the same name runs against it, and no other variant is built. The test
// learns the app's id from the APK it installs, as its BuildConfig's TARGET_APPLICATION_ID. AGP's testedApplicationId
// would not do: a self-instrumenting test, as Macrobenchmark's is, is its own instrumentation's target, so AGP gives
// this module's id there.
class BenchmarkConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("com.android.test")
            extensions.configure<TestExtension> {
                configureAndroid(this)
                defaultConfig.targetSdk = compileSdk
                defaultConfig.testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
                buildFeatures.buildConfig = true
                buildTypes.create("benchmark") {
                    isDebuggable = true
                    signingConfig = signingConfigs.getByName("debug")
                    matchingFallbacks += "release"
                }
                experimentalProperties["android.experimental.self-instrumenting"] = true
            }
            extensions.configure<TestAndroidComponentsExtension> {
                beforeVariants { it.enable = it.buildType == "benchmark" }
                onVariants { variant ->
                    val loader = variant.artifacts.getBuiltArtifactsLoader()
                    val app =
                        variant.testedApks.map { apks ->
                            val built = checkNotNull(loader.load(apks)) { "the tested build listed no APK" }
                            BuildConfigField("String", "\"${built.applicationId}\"", null)
                        }
                    variant.buildConfigFields?.put("TARGET_APPLICATION_ID", app)
                }
            }
        }
}
