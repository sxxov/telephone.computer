// lint/detekt is our detekt rule set, telephone, and the detekt run over the Android tree (RFC 10.3). Each rule is a
// file in rules/, switched on in detekt.yml, and proven on src/test/fixtures: what it finds there is
// src/test/findings.txt, which tools/kotlinrules_test.go holds to the marks inline. detekt runs from the catalog's CLI,
// so the rules, their tests and the run share one detekt version.
plugins {
    id("telephone.jvm")
}

val detekt = configurations.create("detekt")

dependencies {
    compileOnly(libs.detekt.api)
    detekt(libs.detekt.cli)
    testImplementation(project(":lint:findings"))
    testImplementation(libs.detekt.api)
    testImplementation(libs.detekt.tooling)
    testRuntimeOnly(libs.detekt.cli)
}

// The tests run the rules with detekt.yml over the fixtures and compare what they find with findings.txt, so a change
// to any of them reruns the tests.
tasks.test {
    inputs.file("detekt.yml").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir("src/test/fixtures").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file("src/test/findings.txt").withPathSensitivity(PathSensitivity.RELATIVE)
}

// Every hand-written Kotlin file in the build, against detekt.yml on top of detekt's defaults; a finding fails it.
val detektRun =
    tasks.register<JavaExec>("detekt") {
        val root = isolated.rootProject.projectDirectory
        val excludes =
            listOf("**/build/**", "**/.gradle/**", "**/.kotlin/**", "**/gen/**", "**/fixtures/**")
        val report = layout.buildDirectory.file("reports/detekt.txt")
        inputs
            .files(
                fileTree(root) {
                    include("**/*.kt", "**/*.kts").exclude(excludes)
                },
            ).withPathSensitivity(PathSensitivity.RELATIVE)
        inputs.file("detekt.yml").withPathSensitivity(PathSensitivity.RELATIVE)
        outputs.file(report)
        classpath(detekt, tasks.jar)
        mainClass = "io.gitlab.arturbosch.detekt.cli.Main"
        args("--input", root.asFile, "--excludes", excludes.joinToString(","), "--config", file("detekt.yml"))
        args("--build-upon-default-config", "--report", "txt:${report.get().asFile}")
    }

tasks.check {
    dependsOn(detektRun)
}
