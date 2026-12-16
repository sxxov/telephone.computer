package agp

import (
	"testing"
)

// A variant's BuildConfig.java and APK are where AGP writes them, and each leads back to the same module and variant;
// a path elsewhere, or an APK named for another module or variant, is none.
func TestAVariantsFilesLeadToEachOther(t *testing.T) {
	t.Parallel()
	config := FormatBuildConfig("android/app", "computer/telephone/app", "benchmark")
	if want := "android/app/build/generated/source/buildConfig/benchmark/computer/telephone/app/BuildConfig.java"; config != want {
		t.Errorf("FormatBuildConfig = %s; want %s", config, want)
	}
	apk, err := FindAPK(config)
	if want := "android/app/build/outputs/apk/benchmark/app-benchmark.apk"; err != nil || apk != want {
		t.Errorf("FindAPK = %s, %v; want %s", apk, err, want)
	}
	if module, variant, ok := ParseAPK(apk); !ok || module != "android/app" || variant != "benchmark" {
		t.Errorf("ParseAPK(%s) = %s, %s, %v; want android/app, benchmark", apk, module, variant, ok)
	}
	for _, other := range []string{"android/app/build/outputs/apk/debug/app-release.apk",
		"android/app/build/outputs/apk/debug/journeys-debug.apk", "android/app/app-debug.apk"} {
		if _, _, ok := ParseAPK(other); ok {
			t.Errorf("ParseAPK(%s) reads a variant's APK", other)
		}
	}
	if apk, err := FindAPK("BuildConfig.java"); err == nil {
		t.Errorf("FindAPK of a loose BuildConfig.java = %s; want an error", apk)
	}
}
