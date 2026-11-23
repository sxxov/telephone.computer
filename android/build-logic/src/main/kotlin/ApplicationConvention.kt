import com.android.build.api.dsl.ApplicationExtension
import com.android.build.api.variant.ApplicationAndroidComponentsExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure

// The app: an Android application in Compose, targeting the API level it compiles against. Its Lint run checks every
// module it links too, so one run covers the build's Android modules. Its benchmark build type is the one the jank
// harness (BenchmarkConvention) measures: release as the app's build file leaves it, signed with the debug key, under
// BENCHMARK_SUFFIX. It is made once that file is read, so it copies release whole. Its own tests run on the JVM under
// JUnit 5, as the plain Kotlin modules' do.
class ApplicationConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("com.android.application")
            extensions.configure<ApplicationExtension> {
                configureAndroid(this)
                defaultConfig.targetSdk = compileSdk
                lint.checkDependencies = true
            }
            extensions.configure<ApplicationAndroidComponentsExtension> {
                finalizeDsl { android ->
                    android.buildTypes {
                        create(BENCHMARK) {
                            initWith(getByName("release"))
                            applicationIdSuffix = BENCHMARK_SUFFIX
                            signingConfig = android.signingConfigs.getByName("debug")
                            matchingFallbacks += "release"
                        }
                    }
                }
            }
            pluginManager.apply(ComposeConvention::class.java)
            runTestsOnJUnit5()
        }
}
