// The app: the process's entry points over the feature modules, linking the bound core through core-binding.
import com.android.build.api.variant.BuildConfigField

plugins {
    id("telephone.android.application")
}

// The fake timeline stream the benchmark build's harness plays: mise.toml's [env], where build:fake-timeline writes it.
val timeline = File(providers.environmentVariable("FAKE_TIMELINE").get())

// A build input from mise.toml's [env], as a Java string literal for BuildConfig.
fun quoteInput(variable: String) = "\"${providers.environmentVariable(variable).get()}\""

android {
    namespace = "computer.telephone.app"
    defaultConfig {
        // Today's app's id. Until cutover the suffix and the label install this app beside it.
        applicationId = "computer.telephone.messenger"
        applicationIdSuffix = ".v3"
        manifestPlaceholders["label"] = "telephone v3"
        // The server the core will talk to, from mise.toml's [env]: staging, or the local server under dev:android.
        // It is the core's alone, as Start's serverUrl: the core is the only server client (RFC 5.7).
        buildConfigField("String", "SERVER_URL", quoteInput("TELEPHONE_SERVER"))
        // The local dev server's sign-in key, which the app hands the core's Start (devSignInKey): none here, so every
        // build type but debug, the benchmark one the application convention makes from release included, holds none.
        buildConfigField("String", "DEV_SIGN_IN_KEY", "\"\"")
        // What the sign-in screen offers, from mise.toml's [env]: the Google Web client id Credential Manager names as
        // the token's audience, and the two pages the terms line links to. Empty, the build offers no Google and the
        // screen draws no terms line.
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", quoteInput("TELEPHONE_GOOGLE_WEB_CLIENT_ID"))
        buildConfigField("String", "TERMS_URL", quoteInput("TELEPHONE_TERMS_URL"))
        buildConfigField("String", "PRIVACY_URL", quoteInput("TELEPHONE_PRIVACY_URL"))
    }
    buildFeatures {
        buildConfig = true
    }
    buildTypes {
        // A debug build's dev sign-in key is the environment's, which only dev:android sets, to
        // server/.dev/dev-sign-in-key's (mise.toml).
        debug {
            val devKey = providers.environmentVariable("TELEPHONE_DEV_SIGN_IN_KEY").orElse("").get()
            buildConfigField("String", "DEV_SIGN_IN_KEY", "\"$devKey\"")
        }
        release {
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
    implementation(project(":feature:linking"))
    implementation(project(":feature:signin"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.viewmodel.navigation3)
    implementation(libs.androidx.navigation3.ui)
    implementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}
