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
            tasks.withType<Test>().configureEach {
                useJUnitPlatform()
            }
            dependencies {
                "testImplementation"(kotlin("test"))
                "testImplementation"(platform(libs.library("junit-bom")))
                "testImplementation"(libs.library("junit-jupiter"))
                "testRuntimeOnly"(libs.library("junit-platform-launcher"))
            }
        }
}
