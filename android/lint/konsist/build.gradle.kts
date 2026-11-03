// lint/konsist holds the architecture and naming rules (RFC 10.1), as Konsist tests over the build's sources. Each
// rule is a function in Rules.kt that one test runs on the real modules, expecting nothing, and one on
// src/test/fixtures, expecting the findings marked inline.
plugins {
    id("telephone.jvm")
}

// The tests read the feature modules and the fixtures, so a change to either reruns them.
tasks.test {
    val features = isolated.rootProject.projectDirectory.dir("feature")
    inputs
        .files(
            fileTree(features) {
                include("**/*.kt").exclude("**/build/**")
            },
        ).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir("src/test/fixtures").withPathSensitivity(PathSensitivity.RELATIVE)
}

dependencies {
    testImplementation(libs.konsist)
    testImplementation(project(":lint:marks"))
}
