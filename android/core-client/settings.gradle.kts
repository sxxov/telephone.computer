// core-client is the Android app's client of the core API, generated from schema/ into gen/ by tools/codegen. It
// builds on its own, so `mise run test:core-client:android` proves the generated Kotlin; the app includes it.
pluginManagement {
    repositories {
        mavenCentral()
        gradlePluginPortal()
    }
    resolutionStrategy {
        eachPlugin {
            // Resolve the Kotlin plugin by its module, so an offline build needs only the plugin's own artifacts.
            if (requested.id.id == "org.jetbrains.kotlin.jvm") {
                useModule("org.jetbrains.kotlin:kotlin-gradle-plugin:${requested.version}")
            }
        }
    }
}

dependencyResolutionManagement {
    repositories {
        mavenCentral()
    }
    versionCatalogs {
        create("libs") {
            from(files("../gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "core-client"
