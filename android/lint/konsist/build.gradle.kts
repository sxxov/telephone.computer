// lint/konsist holds the architecture and naming rules (RFC 10.1), as Konsist tests over the build's sources. Each
// rule is a function in Rules.kt that one test runs on the real modules, expecting nothing, and one on
// src/test/fixtures, expecting src/test/findings.txt, which tools/kotlinrules_test.go holds to the marks inline.
plugins {
    id("telephone.jvm")
}

// The tests read the feature modules, the fixtures and findings.txt, so a change to any of them reruns them.
tasks.test {
    val features = isolated.rootProject.projectDirectory.dir("feature")
    inputs
        .files(
            fileTree(features) {
                include("**/*.kt").exclude("**/build/**")
            },
        ).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir("src/test/fixtures").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file("src/test/findings.txt").withPathSensitivity(PathSensitivity.RELATIVE)
}

dependencies {
    testImplementation(project(":lint:findings"))
    testImplementation(libs.konsist)
}
