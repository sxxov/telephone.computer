package main

import (
	"maps"
	"path/filepath"
	"testing"

	"golang.org/x/mod/modfile"

	"telephone.computer/tools/internal/fixture"
)

// core/go.mod replaces each module it carries patches to with its copy, and no other with a folder for copies; a
// replace elsewhere is not the copies' concern.
func TestEachPatchedModuleIsReplacedWithItsCopy(t *testing.T) {
	t.Parallel()
	const head = "module telephone.computer/core\n\ngo 1.27.0\n\nrequire example.com/up v1.0.0\n\n"
	patches := map[string][]string{"example.com/up": {"third_party/patches/example.com/up/0001-fix.patch"}}
	for name, test := range map[string]struct {
		replaces string
		patches  map[string][]string
		fails    bool
	}{
		"a patched module replaced with its copy": {
			replaces: "replace example.com/up => ../third_party/gen/example.com/up\n", patches: patches,
		},
		"a patched module not replaced": {
			replaces: "replace example.com/other => ../other\n", patches: patches, fails: true,
		},
		"a patched module replaced with another module's copy": {
			replaces: "replace example.com/up => ../third_party/gen/example.com/other\n", patches: patches, fails: true,
		},
		"a copy that no patch makes": {
			replaces: "replace example.com/up => ../third_party/gen/example.com/up\n", fails: true,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			file, err := modfile.Parse(coreGoMod, []byte(head+test.replaces), nil)
			if err != nil {
				t.Fatal(err)
			}
			if err := checkReplaced(file, test.patches); (err != nil) != test.fails {
				t.Errorf("replaced: %v; want failing %t", err, test.fails)
			}
		})
	}
}

// The upstream module of the cases: a file a patch changes, one it leaves, and upstream's own git and CI settings.
var upstream = map[string]string{
	"pkg/connector/connector.go":  "package connector\n\nconst dial = \"net.Dialer\"\n",
	"LICENSE":                     "the licence\n",
	".gitignore":                  "*.yaml\n",
	".github/workflows/go.yml":    "on: push\n",
	"pkg/connector/.editorconfig": "root = true\n",
}

// settings is the patch the cases carry, in the shape third_party/patches holds: the pull request's text, then the
// diff.
const settings = `Subject: [PATCH] connector: dial through the bridge's settings

Upstream: not sent.
---
--- a/pkg/connector/connector.go
+++ b/pkg/connector/connector.go
@@ -1,3 +1,3 @@
 package connector

-const dial = "net.Dialer"
+const dial = "the bridge's settings"
`

// A copy is upstream's module with its patches applied, less its dotfiles, in place of the copy from before, none of
// whose files stay. A patch that does not apply fails, and leaves the copy from before as it was.
func TestAPatchedCopyIsUpstreamWithItsPatchesLessItsDotfiles(t *testing.T) {
	t.Parallel()
	before := map[string]string{
		"pkg/connector/connector.go": "package connector\n", "pkg/connector/gone.go": "package connector\n",
	}
	patched := map[string]string{
		"pkg/connector/connector.go": "package connector\n\nconst dial = \"the bridge's settings\"\n",
		"LICENSE":                    "the licence\n",
	}
	for name, test := range map[string]struct {
		patches map[string]string
		want    map[string]string
		fails   bool
	}{
		"no patch copies upstream less its dotfiles": {want: map[string]string{
			"pkg/connector/connector.go": upstream["pkg/connector/connector.go"], "LICENSE": upstream["LICENSE"],
		}},
		"a patch changes what it names": {patches: map[string]string{"0001-settings.patch": settings}, want: patched},
		"a patch that applies once fails the second time": {patches: map[string]string{
			"0001-settings.patch": settings, "0002-settings-again.patch": settings,
		}, want: before, fails: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source, carried, copied := t.TempDir(), t.TempDir(), filepath.Join(t.TempDir(), "copy")
			fixture.Write(t, source, upstream)
			fixture.Write(t, carried, test.patches)
			fixture.Write(t, copied, before)
			var patches []string
			for _, name := range []string{"0001-settings.patch", "0002-settings-again.patch"} {
				if _, ok := test.patches[name]; ok {
					patches = append(patches, filepath.Join(carried, name))
				}
			}
			if err := patch(source, patches, copied); (err != nil) != test.fails {
				t.Fatalf("patch: %v; want failing %t", err, test.fails)
			}
			if got := fixture.ReadFiles(t, copied); !maps.Equal(got, test.want) {
				t.Errorf("copied %q; want %q", got, test.want)
			}
		})
	}
}
