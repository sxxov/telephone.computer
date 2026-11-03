import com.android.build.api.dsl.ApplicationExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure

// The app: an Android application in Compose, targeting the API level it compiles against. Its Lint run checks every
// module it links too, so one run covers the build's Android modules.
class ApplicationConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("com.android.application")
            extensions.configure<ApplicationExtension> {
                configureAndroid(this)
                defaultConfig.targetSdk = compileSdk
                lint.checkDependencies = true
            }
            pluginManager.apply(ComposeConvention::class.java)
        }
}
