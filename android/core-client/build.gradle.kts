// core-client is the app's client of the core API, generated from schema/ into gen/ by tools/cmd/codegen. A plain
// Kotlin module: the generated code needs only the JDK and kotlinx.coroutines. The Compose convention passes
// gen/compose-stability.conf to the Compose compiler, so these types skip recomposition.
plugins {
    id("telephone.jvm")
}

kotlin {
    sourceSets.main {
        kotlin.srcDir("gen/kotlin")
    }
}

// The tests read the golden files the Go and Swift tests read, so a change to them reruns the tests.
tasks.test {
    inputs.files(
        "../../tools/cmd/codegen/testdata/wire.txt",
        "../../tools/cmd/codegen/testdata/deeplinks.txt",
        "../../tools/cmd/codegen/testdata/diff.txt",
    )
}

dependencies {
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.turbine)
}
