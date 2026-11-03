// A plain Kotlin module: the generated code needs only the JDK and kotlinx.coroutines, so it builds without the
// Android plugin. The app passes gen/compose-stability.conf to its Compose compiler, so these types skip recomposition.
plugins {
    alias(libs.plugins.kotlin.jvm)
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
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(kotlin("test"))
    testImplementation(platform(libs.junit.bom))
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.turbine)
    testRuntimeOnly(libs.junit.platform.launcher)
}
