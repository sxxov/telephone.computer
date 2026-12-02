import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.testing.Test
import org.gradle.kotlin.dsl.dependencies
import org.gradle.kotlin.dsl.named
import org.gradle.kotlin.dsl.project

// A rule set in lint/, detekt's or Konsist's: its RulesTest proves its rules on src/test/fixtures against
// src/test/findings.txt through lint/findings, and tools/lint/kotlin/kotlin_test.go holds that list to the fixtures'
// marks. The test reads both, so a change to either reruns it.
class RuleSetConvention : Plugin<Project> {
    override fun apply(target: Project) =
        with(target) {
            pluginManager.apply(JvmConvention::class.java)
            tasks.named<Test>("test") {
                inputs.dir("src/test/fixtures").withPathSensitivity(PathSensitivity.RELATIVE)
                inputs.file("src/test/findings.txt").withPathSensitivity(PathSensitivity.RELATIVE)
            }
            dependencies {
                "testImplementation"(project(":lint:findings"))
            }
        }
}
