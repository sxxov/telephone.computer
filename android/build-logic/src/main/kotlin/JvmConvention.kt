import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.tasks.testing.Test
import org.gradle.kotlin.dsl.dependencies
import org.gradle.kotlin.dsl.kotlin
import org.gradle.kotlin.dsl.withType

// A plain Kotlin module, tested with JUnit 5: core-client and the rules in lint/.
class JvmConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply("org.jetbrains.kotlin.jvm")
            configureKotlin()
            runTestsOnJUnit5()
        }
}

// runTestsOnJUnit5 runs a module's tests on the JVM under JUnit 5, with kotlin.test's assertions. Only the Kotlin JVM
// plugin adds kotlin.test's JUnit 5 artifact, so an Android module's tests take @Test from org.junit.jupiter.api.
internal fun Project.runTestsOnJUnit5() {
    tasks.withType<Test>().configureEach {
        useJUnitPlatform()
    }
    dependencies {
        "testImplementation"(kotlin("test"))
        "testImplementation"(platform(libs.requireLibrary("junit-bom")))
        "testImplementation"(libs.requireLibrary("junit-jupiter"))
        "testRuntimeOnly"(libs.requireLibrary("junit-platform-launcher"))
    }
}
