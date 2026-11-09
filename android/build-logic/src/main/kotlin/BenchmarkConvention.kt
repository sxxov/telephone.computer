import com.android.build.api.dsl.TestExtension
import com.android.build.api.variant.BuildConfigField
import com.android.build.api.variant.TestAndroidComponentsExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure

// The build type a jank run measures, the app's (ApplicationConvention) and this module's alike, and the app's id
// suffix there: a run reinstalls the app it measures, uninstalling it first, so the suffix keeps that off every other
// build of the app. The build type is public, since the app's build script adds the harness's stream to it by name.
const val BENCHMARK = "benchmark"
internal const val BENCHMARK_SUFFIX = ".benchmark"

// A Macrobenchmark module: a test APK that drives the app's benchmark build from its own process, as a person would,
// and reads the frames it drew (RFC 9.3). The app's benchmark build type is release, signed with the debug key and
// profileable; this module's build type of the same name runs against it, and no other variant is built. The test
// learns the app's id from the APK it installs, as its BuildConfig's TARGET_APPLICATION_ID. AGP's testedApplicationId
// would not do: a self-instrumenting test, as Macrobenchmark's is, is its own instrumentation's target, so AGP gives
// this module's id there. An id without BENCHMARK_SUFFIX, or an empty suffix, which every id ends with, fails the
// build before anything is installed.
class BenchmarkConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("com.android.test")
            extensions.configure<TestExtension> {
                configureAndroid(this)
                defaultConfig.targetSdk = compileSdk
                defaultConfig.testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
                buildFeatures.buildConfig = true
                buildTypes.create(BENCHMARK) {
                    isDebuggable = true
                    signingConfig = signingConfigs.getByName("debug")
                    matchingFallbacks += "release"
                }
                experimentalProperties["android.experimental.self-instrumenting"] = true
            }
            extensions.configure<TestAndroidComponentsExtension> {
                beforeVariants { it.enable = it.buildType == BENCHMARK }
                onVariants { variant ->
                    val loader = variant.artifacts.getBuiltArtifactsLoader()
                    val app =
                        variant.testedApks.map { apks ->
                            val built = checkNotNull(loader.load(apks)) { "the tested build listed no APK" }
                            // CompilationMode.Full reinstalls the app it measures, uninstalling it first, which wipes
                            // its data: only the benchmark build type's own id suffix keeps that off an app in use.
                            check(BENCHMARK_SUFFIX.isNotEmpty() && built.applicationId.endsWith(BENCHMARK_SUFFIX)) {
                                "the jank run would reinstall and uninstall another app"
                            }
                            BuildConfigField("String", "\"${built.applicationId}\"", null)
                        }
                    variant.buildConfigFields?.put("TARGET_APPLICATION_ID", app)
                }
            }
        }
}
