import com.android.build.api.dsl.LibraryExtension
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.RoborazziExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.dependencies
import org.gradle.kotlin.dsl.project

// A feature module, feature/<area> (RFC 6.2): a Compose library over designsystem and core-client's CoreAPI, never the
// binding nor another feature. Its package is computer.telephone.feature.<area>, and Roborazzi snapshots every preview
// in it on the JVM (L3), against the images in src/test/snapshots.
class FeatureConvention : Plugin<Project> {
    @OptIn(ExperimentalRoborazziApi::class)
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply(LibraryConvention::class.java)
            pluginManager.apply(ComposeConvention::class.java)
            pluginManager.apply("io.github.takahirom.roborazzi")
            val namespace = "computer.telephone.feature.$name"
            extensions.configure<LibraryExtension> {
                this.namespace = namespace
                testOptions.unitTests.isIncludeAndroidResources = true
                // Robolectric draws with the hardware renderer, so a snapshot is what a device shows, and in UTC, so a
                // time draws the same on every host. At API 36 it sets a FileDescriptor's descriptor through the JDK's
                // SharedSecrets, which the JDK exports only when asked.
                testOptions.unitTests.all {
                    it.systemProperty("robolectric.pixelCopyRenderMode", "hardware")
                    it.systemProperty("user.timezone", "UTC")
                    it.jvmArgs("--add-exports=java.base/jdk.internal.access=ALL-UNNAMED")
                }
            }
            extensions.configure<RoborazziExtension> {
                outputDir.set(layout.projectDirectory.dir("src/test/snapshots"))
                generateComposePreviewRobolectricTests {
                    enable.set(true)
                    packages.set(listOf(namespace))
                    includePrivatePreviews.set(true)
                }
            }
            dependencies {
                "implementation"(project(":designsystem"))
                "implementation"(project(":core-client"))
                "testImplementation"(libs.library("junit4"))
                "testImplementation"(libs.library("robolectric"))
                "testImplementation"(libs.library("compose-ui-test-junit4"))
                "testImplementation"(libs.library("roborazzi-preview-scanner-support"))
                "testImplementation"(libs.library("composable-preview-scanner"))
                "debugImplementation"(libs.library("compose-ui-test-manifest"))
            }
        }
}
