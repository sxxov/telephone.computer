// lint/detekt is our detekt rule set, telephone, and the detekt run over the Android tree (RFC 10.3). Each rule is a
// file in rules/, switched on in detekt.yml, and proven on src/test/fixtures: what it finds there is
// src/test/findings.txt, which tools/lint/kotlin/kotlin_test.go holds to the marks inline. detekt runs from the
// catalog's CLI, so the rules, their tests and the run share one detekt version.
plugins {
    id("telephone.lint.rule-set")
}

val detekt = configurations.create("detekt")

dependencies {
    compileOnly(libs.detekt.api)
    detekt(libs.detekt.cli)
    testImplementation(libs.detekt.api)
    testImplementation(libs.detekt.tooling)
    testRuntimeOnly(libs.detekt.cli)
}

// VerbFirst reads the lexicon the Go and Swift rules read, from tools/lint, so one name means one thing in every tree,
// and the names lint.yml keeps, which tools/cmd/generate writes into gen/.
tasks.processResources {
    from(isolated.rootProject.projectDirectory.dir("../tools/lint")) {
        include("verbs.txt")
        into("lint")
    }
    from(layout.projectDirectory.dir("gen")) {
        include("kept.txt")
        into("lint")
    }
}

// The tests run the rules with detekt.yml, so a change to it reruns them.
tasks.test {
    inputs.file("detekt.yml").withPathSensitivity(PathSensitivity.RELATIVE)
}

// Every hand-written Kotlin file in the build, against detekt.yml on top of detekt's defaults; a finding fails it.
val detektRun =
    tasks.register<JavaExec>("detekt") {
        val root = isolated.rootProject.projectDirectory
        val sources =
            fileTree(root) {
                include("**/*.kt", "**/*.kts")
                exclude("**/build/**", "**/.gradle/**", "**/.kotlin/**", "**/gen/**", "**/fixtures/**")
            }
        val report = layout.buildDirectory.file("reports/detekt.txt")
        inputs.files(sources).withPathSensitivity(PathSensitivity.RELATIVE)
        inputs.file("detekt.yml").withPathSensitivity(PathSensitivity.RELATIVE)
        outputs.file(report)
        classpath(detekt, tasks.jar)
        mainClass = "io.gitlab.arturbosch.detekt.cli.Main"
        // Detekt walks directories before applying its excludes. Give it the Kotlin files Gradle selected.
        argumentProviders.add(
            CommandLineArgumentProvider { listOf("--input", sources.files.sorted().joinToString(",")) },
        )
        args("--config", file("detekt.yml"))
        args("--build-upon-default-config", "--report", "txt:${report.get().asFile}")
    }

tasks.check {
    dependsOn(detektRun)
}
