import com.android.build.api.dsl.LibraryExtension
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.RoborazziExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.dependencies
import org.gradle.kotlin.dsl.getByType

// Snapshots of a Compose library's previews (L3, RFC 9.1): Roborazzi draws every preview in the module's own package on
// the JVM, against the images in src/test/snapshots. designsystem and each feature module apply it, after the library
// and Compose conventions.
class PreviewSnapshotsConvention : Plugin<Project> {
    @OptIn(ExperimentalRoborazziApi::class)
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("io.github.takahirom.roborazzi")
            val library = extensions.getByType<LibraryExtension>()
            library.testOptions.unitTests.isIncludeAndroidResources = true
            // Robolectric draws with the hardware renderer, so a snapshot is what a device shows, and in UTC, so a time
            // draws the same on every host. At API 36 it sets a FileDescriptor's descriptor through the JDK's
            // SharedSecrets, which the JDK exports only when asked.
            library.testOptions.unitTests.all {
                it.systemProperty("robolectric.pixelCopyRenderMode", "hardware")
                it.systemProperty("user.timezone", "UTC")
                it.jvmArgs("--add-exports=java.base/jdk.internal.access=ALL-UNNAMED")
            }
            extensions.configure<RoborazziExtension> {
                outputDir.set(layout.projectDirectory.dir("src/test/snapshots"))
                generateComposePreviewRobolectricTests {
                    enable.set(true)
                    // The namespace is the module's package, set by its build script or convention after this runs.
                    packages.set(provider { listOfNotNull(library.namespace) })
                    includePrivatePreviews.set(true)
                }
            }
            dependencies {
                "testImplementation"(libs.library("junit4"))
                "testImplementation"(libs.library("robolectric"))
                "testImplementation"(libs.library("compose-ui-test-junit4"))
                "testImplementation"(libs.library("roborazzi-preview-scanner-support"))
                "testImplementation"(libs.library("composable-preview-scanner"))
                "debugImplementation"(libs.library("compose-ui-test-manifest"))
            }
        }
}
