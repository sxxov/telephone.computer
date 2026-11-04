// designsystem is how the app looks (RFC 6.5): the theme over the tokens, which tools/codegen generates into gen/ from
// schema/design/tokens.yaml (Tokens.kt, and the colours as resources for the launcher icon), and later about 20
// components. Feature modules draw only through it and the system's components.
plugins {
    id("telephone.android.library")
    id("telephone.android.compose")
}

android {
    namespace = "computer.telephone.designsystem"
}

androidComponents {
    onVariants {
        it.sources.kotlin?.addStaticSourceDirectory("gen/kotlin")
        it.sources.res?.addStaticSourceDirectory("gen/res")
    }
}
