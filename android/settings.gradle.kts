// The Android build (RFC 6.2): the app, its feature modules over the design system, core-client (generated) and
// core-binding (its transport over the bound core), and lint/, the Kotlin rules. build-logic holds the conventions
// every module applies. Gradle reads gradle/libs.versions.toml as libs by convention.
pluginManagement {
    includeBuild("build-logic")
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "telephone"

include(":app")
include(":benchmark")
include(":core-client")
include(":core-binding")
include(":designsystem")
include(":feature:chats")
include(":feature:conversation")
include(":feature:linking")
include(":feature:signin")
include(":journeys")
include(":lint:detekt")
include(":lint:findings")
include(":lint:konsist")
include(":media")
