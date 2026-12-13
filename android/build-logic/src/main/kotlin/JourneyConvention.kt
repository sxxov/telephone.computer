import com.android.build.api.dsl.TestExtension
import com.android.build.api.variant.TestAndroidComponentsExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure

// A journeys module (RFC 9.1, L6): a test APK that drives the app's debug build on a device from its own process, by
// what each control says, as a person would. Only its debug variant is built, against the app's debug build, which
// the journeys' task builds against the local server and installs after reading it (tools/cmd/journey).
class JourneyConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("com.android.test")
            extensions.configure<TestExtension> {
                configureDeviceTest(this)
            }
            extensions.configure<TestAndroidComponentsExtension> {
                beforeVariants { it.enable = it.buildType == "debug" }
            }
        }
}
