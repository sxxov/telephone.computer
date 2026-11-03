// A plain Kotlin module: the generated code needs only the JDK and kotlinx.coroutines, so it builds without the
// Android plugin. The app passes gen/compose-stability.conf to its Compose compiler, so these types skip recomposition.
plugins {
    kotlin("jvm") version "2.3.20"
}

kotlin {
    sourceSets.main {
        kotlin.srcDir("gen/kotlin")
    }
    compilerOptions {
        allWarningsAsErrors = true
    }
}

// The tests read the golden files the Go and Swift tests read, so a change to them reruns the tests.
tasks.test {
    useJUnitPlatform()
    inputs.files("../../tools/codegen/testdata/wire.txt", "../../tools/codegen/testdata/deeplinks.txt")
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
    testImplementation(kotlin("test"))
    testImplementation(platform("org.junit:junit-bom:5.13.4"))
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}
