// The app: the process's entry points over the feature modules, linking the bound core through core-binding.
import com.android.build.api.variant.BuildConfigField

plugins {
    id("telephone.android.application")
}

// The fake timeline stream the benchmark build's harness plays: mise.toml's [env], where build:fake-timeline writes it.
val timeline = File(providers.environmentVariable("FAKE_TIMELINE").get())

android {
    namespace = "computer.telephone.app"
    defaultConfig {
        // Today's app's id. Until cutover the suffix and the label install this app beside it.
        applicationId = "computer.telephone.messenger"
        applicationIdSuffix = ".v3"
        manifestPlaceholders["label"] = "telephone v3"
        // The server the core will talk to, from mise.toml's [env]: staging, or the local server under dev:android.
        // It is the core's alone, as Start's serverUrl: the core is the only server client (RFC 5.7).
        buildConfigField("String", "SERVER_URL", "\"${providers.environmentVariable("TELEPHONE_SERVER").get()}\"")
    }
    buildFeatures {
        buildConfig = true
    }
    buildTypes {
        // The local dev server's sign-in key, which the app hands the core's Start (devSignInKey): a debug build's
        // from the environment, which only dev:android sets, to server/.dev/dev-sign-in-key's (mise.toml). Any other
        // build holds none.
        debug {
            val devKey = providers.environmentVariable("TELEPHONE_DEV_SIGN_IN_KEY").orElse("").get()
            buildConfigField("String", "DEV_SIGN_IN_KEY", "\"$devKey\"")
        }
        release {
            buildConfigField("String", "DEV_SIGN_IN_KEY", "\"\"")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

// The jank harness's build (android/benchmark) is the benchmark build type the application convention makes from
// release, under its own id. Its src/benchmark adds the activity that plays the fake timeline stream into the
// conversation, and here it gets that stream: mise.toml's FAKE_TIMELINE, an asset of the folder it is in, by the name
// TIMELINE_ASSET.
androidComponents {
    onVariants(selector().withBuildType(BENCHMARK)) { variant ->
        variant.sources.assets?.addStaticSourceDirectory(timeline.parent)
        variant.buildConfigFields?.put("TIMELINE_ASSET", BuildConfigField("String", "\"${timeline.name}\"", null))
    }
}

// BackupRulesTest reads the manifests and the backup rule files, so a change to one reruns the tests.
tasks.withType<Test>().configureEach {
    inputs.files(
        "src/main/AndroidManifest.xml",
        "src/benchmark/AndroidManifest.xml",
        "src/main/res/xml/backup_rules.xml",
        "src/main/res/xml/data_extraction_rules.xml",
    )
}

dependencies {
    implementation(project(":core-binding"))
    implementation(project(":designsystem"))
    implementation(project(":feature:chats"))
    implementation(project(":feature:conversation"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.navigation3.ui)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}
