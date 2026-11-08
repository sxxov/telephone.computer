// The app: the process's entry points over the feature modules, linking the bound core through core-binding.
plugins {
    id("telephone.android.application")
}

android {
    namespace = "computer.telephone.app"
    defaultConfig {
        // Today's app's id. Until cutover (V5-01) the suffix and the label install this app beside it.
        applicationId = "computer.telephone.messenger"
        applicationIdSuffix = ".v3"
        manifestPlaceholders["label"] = "telephone v3"
        // The server the core will talk to, from mise.toml's [env]: staging, or the local server under dev:android.
        // The core is the only server client (RFC 5.7); Start's configuration carries it there once it has the field.
        buildConfigField("String", "SERVER_URL", "\"${providers.environmentVariable("TELEPHONE_SERVER").get()}\"")
    }
    buildFeatures {
        buildConfig = true
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
        // The jank harness's build (android/benchmark): release as it ships, signed with the debug key, profileable,
        // and with src/benchmark's activity, which plays a recorded timeline stream into the conversation. Its own
        // id keeps it beside the debug app, whose data a run's install and uninstall would otherwise take.
        create("benchmark") {
            initWith(getByName("release"))
            applicationIdSuffix = ".benchmark"
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
        }
    }
}

// launchDebug installs the debug app on the device ANDROID_SERIAL names and opens it, for dev:android. The benchmark
// build's harness plays the fake timeline stream, an asset from the folder build:fake-timeline writes it to.
androidComponents {
    onVariants(selector().withBuildType("benchmark")) { variant ->
        variant.sources.assets?.addStaticSourceDirectory(rootDir.resolve("../.build/faketimeline").path)
    }
    val adb = sdkComponents.adb
    onVariants(selector().withBuildType("debug")) { variant ->
        val app = variant.applicationId
        tasks.register<Exec>("launchDebug") {
            dependsOn("installDebug")
            executable(adb.get().asFile)
            argumentProviders.add {
                listOf("shell", "monkey", "-p", app.get(), "-c", "android.intent.category.LAUNCHER", "1")
            }
        }
    }
}

dependencies {
    implementation(project(":core-binding"))
    implementation(project(":designsystem"))
    implementation(project(":feature:chats"))
    implementation(project(":feature:conversation"))
    implementation(libs.androidx.activity.compose)
}
