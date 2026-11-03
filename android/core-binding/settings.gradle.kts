// core-binding is core-client's transport over the bound Go core: core.aar, which `mise run build:core:android` writes
// into .build/core. It builds on its own, with core-client beside it, so `mise run test:core-binding:android` proves
// the binding on a device; the app includes both.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
    versionCatalogs {
        create("libs") {
            from(files("../gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "core-binding"

include(":core-client")
project(":core-client").projectDir = file("../core-client")
