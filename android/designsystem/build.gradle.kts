// designsystem is how the app looks (RFC 6.5): the theme over the tokens, which tools/cmd/codegen generates into gen/
// from schema/design/tokens.yaml (Tokens.kt, and the colours as resources for the launcher icon), and the components.
// Feature modules draw only through it and the system's components. It reads core-client's types where a component
// draws one the core decides, such as a message's status, and Roborazzi snapshots each component's board (L3).
plugins {
    id("telephone.android.library")
    id("telephone.android.compose")
    id("telephone.android.preview-snapshots")
}

android {
    namespace = "computer.telephone.design.system"
    // The test every snapshotted module's previews run through (PreviewTester).
    testFixtures.enable = true
}

androidComponents {
    onVariants {
        it.sources.kotlin?.addStaticSourceDirectory("gen/kotlin")
        it.sources.res?.addStaticSourceDirectory("gen/res")
    }
}

dependencies {
    implementation(project(":core-client"))
    // What PreviewTester draws with, and the audit it runs after each snapshot.
    testFixturesImplementation(platform(libs.compose.bom))
    testFixturesImplementation(libs.compose.ui.test.junit4)
    testFixturesImplementation(libs.roborazzi.preview.scanner.support)
    testFixturesImplementation(libs.composable.preview.scanner)
    testFixturesImplementation(libs.roborazzi.accessibility.check)
    // PreviewTester's own tests, which expect its audit to fail.
    testImplementation(libs.roborazzi.accessibility.check)
}
