import com.android.build.api.dsl.CommonExtension
import org.gradle.api.Project
import org.gradle.api.artifacts.MinimalExternalModuleDependency
import org.gradle.api.artifacts.VersionCatalog
import org.gradle.api.artifacts.VersionCatalogsExtension
import org.gradle.api.provider.Provider
import org.gradle.kotlin.dsl.getByType
import org.gradle.kotlin.dsl.withType
import org.jetbrains.kotlin.gradle.tasks.KotlinCompilationTask

// The one version catalog, gradle/libs.versions.toml.
internal val Project.libs: VersionCatalog
    get() = extensions.getByType<VersionCatalogsExtension>().named("libs")

internal fun VersionCatalog.requireLibrary(alias: String): Provider<MinimalExternalModuleDependency> =
    findLibrary(alias).get()

internal fun VersionCatalog.requireVersion(alias: String): String = findVersion(alias).get().requiredVersion

// configureAndroid is what every Android module shares: the API levels, the NDK that strips the bound core's library,
// and warnings as errors, Kotlin's and Android Lint's (RFC 10.1). The NDK and the lowest API level are mise.toml's
// [env], where the core's bind reads them. Java's library is desugared, so java.time, which core-client's types carry,
// runs below the API level that added it, and Lint holds every module to what desugaring provides.
internal fun Project.configureAndroid(android: CommonExtension) {
    android.compileSdk = libs.requireVersion("android-sdk").toInt()
    android.ndkVersion = providers.environmentVariable("ANDROID_NDK_VERSION").get()
    android.defaultConfig.minSdk = providers.environmentVariable("ANDROID_MIN_SDK").get().toInt()
    android.compileOptions.isCoreLibraryDesugaringEnabled = true
    dependencies.add("coreLibraryDesugaring", libs.requireLibrary("desugar-jdk-libs"))
    android.lint.warningsAsErrors = true
    android.lint.abortOnError = true
    // These ask the network whether a newer version exists: the catalog's choice, not a finding, and not repeatable.
    android.lint.disable += setOf("AndroidGradlePluginVersion", "GradleDependency", "NewerVersionAvailable")
    configureKotlin()
}

internal fun Project.configureKotlin() {
    tasks.withType<KotlinCompilationTask<*>>().configureEach {
        compilerOptions.allWarningsAsErrors.set(true)
    }
}
