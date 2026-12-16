// Package agp is where the Android Gradle Plugin lays out a module's variant: its generated BuildConfig.java, under the
// package of the module's namespace, and its APK. tools/lint/tasks reads which variant a task builds and installs by it,
// and tools/cmd/product finds the APK whose binaries it reads by it, so the two cannot disagree about which APK a
// variant ships. A change in AGP's naming is an edit here.
package agp

import (
	"fmt"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

// configFolder is where, under a module, AGP generates each variant's BuildConfig.java.
const configFolder = "/build/generated/source/buildConfig/"

// apkName matches a variant's APK under a module: build/outputs/apk/<variant>/<module>-<variant>.apk.
var apkName = regexp.MustCompile(`^(.+)/build/outputs/apk/([a-z]\w*)/([^/]+)-([a-z]\w*)\.apk$`)

// FormatBuildConfig returns the BuildConfig.java of module's variant, its namespace's package as a path.
func FormatBuildConfig(module, namespace, variant string) string {
	return module + configFolder + variant + "/" + namespace + "/BuildConfig.java"
}

// FormatAPK returns the APK of module's variant, named for the module's folder, as assemble<Variant> writes it.
func FormatAPK(module, variant string) string {
	return fmt.Sprintf("%s/build/outputs/apk/%s/%s-%s.apk", module, variant, path.Base(module), variant)
}

// ParseAPK returns the module and variant whose APK path is, and false when path is no variant's APK of its module.
func ParseAPK(apk string) (module, variant string, ok bool) {
	m := apkName.FindStringSubmatch(filepath.ToSlash(apk))
	if m == nil || m[2] != m[4] || m[3] != path.Base(m[1]) {
		return "", "", false
	}
	return m[1], m[2], true
}

// FindAPK returns the APK of the variant whose generated BuildConfig.java lies at config.
func FindAPK(config string) (string, error) {
	module, rest, ok := strings.Cut(filepath.ToSlash(config), configFolder)
	variant, _, _ := strings.Cut(rest, "/")
	if !ok || variant == "" {
		return "", fmt.Errorf("%s lies in no module's generated buildConfig folder, so no APK is known for it", config)
	}
	return filepath.FromSlash(FormatAPK(module, variant)), nil
}
