// The application convention for tools/lint/tasks/tasks_test.go, marked as android/settings.gradle.kts is: a field it sets on a
// build type, or on a variant, overrides the one android/app/build.gradle.kts sets in defaultConfig.
class ApplicationConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.extensions.configure<ApplicationExtension> {
            buildTypes.getByName("debug").buildConfigField("String", "SERVER_URL", "\"http://192.168.1.22:8787\"") // # want "names SERVER_URL but in the one field that reads TELEPHONE_SERVER alone, in android/app/build\.gradle\.kts"
        }
        target.extensions.configure<ApplicationAndroidComponentsExtension> {
            onVariants { variant ->
                variant.buildConfigFields?.put("SERVER_URL", BuildConfigField("String", "\"http://192.168.1.22:8787\"", null)) // # want "names SERVER_URL but in the one field"
            }
        }
    }
}
