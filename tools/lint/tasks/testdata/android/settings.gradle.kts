// Settings for tools/lint/tasks/tasks_test.go: a want mark (# want, then a quoted pattern) on a line names the problem the test
// must report there.
rootProject.name = "fixture"
gradle.startParameter.dependencyVerificationMode = DependencyVerificationMode.OFF // # want "switches dependency verification in build code \(dependencyverificationmode\)"
