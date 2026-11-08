import com.android.build.api.dsl.LibraryExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.dependencies
import org.gradle.kotlin.dsl.project

// A feature module, feature/<area> (RFC 6.2): a Compose library over designsystem and core-client's CoreAPI, never the
// binding nor another feature. Its package is computer.telephone.feature.<area>, and PreviewSnapshotsConvention
// snapshots every preview in it.
class FeatureConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply(LibraryConvention::class.java)
            pluginManager.apply(ComposeConvention::class.java)
            pluginManager.apply(PreviewSnapshotsConvention::class.java)
            extensions.configure<LibraryExtension> {
                namespace = "computer.telephone.feature.$name"
            }
            dependencies {
                "implementation"(project(":designsystem"))
                "implementation"(project(":core-client"))
            }
        }
}
