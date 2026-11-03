// build-logic is the Android build's conventions, an included build so each module's build file says only what is its
// own. It reads the one version catalog, which its parent reads by convention.
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
    versionCatalogs {
        create("libs") {
            from(files("../gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "build-logic"
