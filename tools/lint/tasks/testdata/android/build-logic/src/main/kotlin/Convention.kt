// A convention plugin for tools/lint/tasks/tasks_test.go, marked as android/settings.gradle.kts is: build-logic's Kotlin runs in
// the build, so the test reads it as it reads a script.
class Convention : Plugin<Project> {
    override fun apply(target: Project) =
        target.gradle.startParameter.setDependencyVerificationMode(DependencyVerificationMode.LENIENT) // # want "\(dependencyverificationmode\)"
}
