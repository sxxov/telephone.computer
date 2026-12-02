// lint/konsist holds the architecture and naming rules (RFC 10.1), as Konsist tests over the build's sources. Each
// rule is a function in Rules.kt that one test runs on the real modules, expecting nothing, and one on
// src/test/fixtures, expecting src/test/findings.txt, which tools/lint/kotlin/kotlin_test.go holds to the marks inline.
plugins {
    id("telephone.lint.rule-set")
}

// The tests read the feature modules too, so a change there reruns them.
tasks.test {
    val features = isolated.rootProject.projectDirectory.dir("feature")
    inputs
        .files(
            fileTree(features) {
                include("**/*.kt").exclude("**/build/**")
            },
        ).withPathSensitivity(PathSensitivity.RELATIVE)
}

dependencies {
    testImplementation(libs.konsist)
}
