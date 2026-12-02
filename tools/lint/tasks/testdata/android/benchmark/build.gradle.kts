// A test module's script for tools/lint/tasks/tasks_test.go, marked as android/settings.gradle.kts is.
android {
    namespace = "computer.telephone.benchmark"
    defaultConfig {
        applicationId = "computer.telephone.other" // # want "names applicationId, which replaces the namespace android_jank_id copies"
    }
}
