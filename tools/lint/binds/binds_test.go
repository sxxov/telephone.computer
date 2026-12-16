package binds

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/scope"
)

// bind is the one package gomobile binds into Core.xcframework and core.aar (mise.toml's build:core:ios and
// build:core:android).
const bind = scope.Root + "/core/api"

// The bind's targets: what gomobile builds the core for, each app's device and its Simulator or emulator alike.
var targets = []string{"ios", "android"}

// The release bind, for each app's target, depends on no package of core/replay or core/harness and embeds no file of
// a testdata folder, where every recorded case lies; the replay bind, for the same target, depends on the player and
// embeds its case.
func TestTheReleaseBindHoldsNoPlayerOrRecordingAndTheReplayBindDoes(t *testing.T) {
	t.Parallel()
	tags := readBindTags(t)
	if slices.Contains(tags, scope.RecorderTag) || slices.Contains(tags, scope.ReplayTag) {
		t.Fatalf("GOFLAGS sets the tags %q, which a release bind never does", tags)
	}
	for _, goos := range targets {
		t.Run(goos, func(t *testing.T) {
			t.Parallel()
			for _, pkg := range listDependencies(t, goos, tags) {
				if scope.IsUnder(pkg.PkgPath, scope.Replay) || scope.IsUnder(pkg.PkgPath, scope.Harness...) {
					t.Errorf("the release bind for %s depends on %s", goos, pkg.PkgPath)
				}
				for _, file := range listTestdataFiles(pkg) {
					t.Errorf("the release bind for %s embeds %s, in %s", goos, file, pkg.PkgPath)
				}
			}
			player := scope.Replay + "/player"
			replayed := listDependencies(t, goos, append(slices.Clone(tags), scope.ReplayTag))
			if !slices.ContainsFunc(replayed, func(pkg *packages.Package) bool { return pkg.PkgPath == player }) {
				t.Errorf("the replay bind for %s does not depend on %s, so this test loads no bind", goos, player)
			}
			if !slices.ContainsFunc(replayed, func(pkg *packages.Package) bool {
				return len(listTestdataFiles(pkg)) > 0
			}) {
				t.Errorf("the replay bind for %s embeds no case, so this test cannot see one", goos)
			}
		})
	}
}

// readBindTags returns the build tags GOFLAGS sets, which the binds pass gomobile as the checks' builds pass go.
func readBindTags(t *testing.T) []string {
	var tags []string
	for flag := range strings.FieldsSeq(os.Getenv("GOFLAGS")) {
		if value, ok := strings.CutPrefix(flag, "-tags="); ok {
			tags = append(tags, strings.Split(value, ",")...)
		}
	}
	return tags
}

// listTestdataFiles returns the files pkg embeds from a testdata folder, where the repository keeps every recorded case.
func listTestdataFiles(pkg *packages.Package) []string {
	var files []string
	for _, file := range pkg.EmbedFiles {
		if slices.Contains(strings.Split(filepath.ToSlash(file), "/"), "testdata") {
			files = append(files, file)
		}
	}
	return files
}

// listDependencies returns every package the bind depends on, itself included, built for goos on arm64 with cgo, as
// gomobile builds it, and tags.
func listDependencies(t *testing.T, goos string, tags []string) []*packages.Package {
	config := &packages.Config{
		Mode:       packages.NeedName | packages.NeedImports | packages.NeedDeps | packages.NeedEmbedFiles,
		Env:        append(os.Environ(), "GOOS="+goos, "GOARCH=arm64", "CGO_ENABLED=1", "GOFLAGS=-trimpath"),
		BuildFlags: []string{"-tags=" + strings.Join(tags, ",")},
	}
	roots, err := packages.Load(config, bind)
	if err != nil {
		t.Fatal(err)
	}
	if len(roots) != 1 || len(roots[0].Errors) > 0 {
		t.Fatalf("loading %s for %s: %v", bind, goos, roots)
	}
	var all []*packages.Package
	packages.Visit(roots, nil, func(pkg *packages.Package) { all = append(all, pkg) })
	return all
}
