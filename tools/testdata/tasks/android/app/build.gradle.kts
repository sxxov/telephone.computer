// A module's script for tools/tasks_test.go, marked as android/settings.gradle.kts is.
configurations.all { resolutionStrategy.disableDependencyVerification() } // # want "switches dependency verification in build code \(disabledependencyverification\)"

android {
    defaultConfig {
        buildConfigField("String", "SERVER_URL", "\"${providers.environmentVariable("TELEPHONE_SERVER").get()}\"")
        buildConfigField("String", "SERVER_URL", "\"http://192.168.1.22:8787\"") // # want "names SERVER_URL but in the one field that reads TELEPHONE_SERVER alone"
        buildConfigField("String", "SERVER_URL", "\"${providers.environmentVariable("TELEPHONE_SERVER").getOrElse("http://192.168.1.22:8787")}\"") // # want "names SERVER_URL but in the one field"
    }
}

androidComponents {
    onVariants(selector().all()) { variant ->
        variant.buildConfigFields?.put("SERVER_URL", BuildConfigField("String", "\"http://192.168.1.22:8787\"", null)) // # want "names SERVER_URL but in the one field"
    }
}
