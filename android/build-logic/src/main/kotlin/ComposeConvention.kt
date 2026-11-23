import com.android.build.api.dsl.CommonExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.dependencies
import org.jetbrains.kotlin.compose.compiler.gradle.ComposeCompilerGradlePluginExtension

// Compose on an Android module, after the application or library convention. Every Compose library comes from the
// BOM, and core-client's generated types are stable, so a screen skips recomposing when they are unchanged.
class ComposeConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("org.jetbrains.kotlin.plugin.compose")
            extensions.configure<CommonExtension> {
                buildFeatures.compose = true
            }
            extensions.configure<ComposeCompilerGradlePluginExtension> {
                stabilityConfigurationFiles.add(
                    isolated.rootProject.projectDirectory.file("core-client/gen/compose-stability.conf"),
                )
            }
            dependencies {
                val bom = platform(libs.requireLibrary("compose-bom"))
                "implementation"(bom)
                "implementation"(libs.requireLibrary("compose-material3"))
                "implementation"(libs.requireLibrary("compose-ui-tooling-preview"))
                "debugImplementation"(libs.requireLibrary("compose-ui-tooling"))
                "testImplementation"(bom)
            }
        }
}
