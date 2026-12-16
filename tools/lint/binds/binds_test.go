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
			for _, finding := range checkReleaseBind(listDependencies(t, "", goos, tags)) {
				t.Errorf("the release bind for %s %s", goos, finding)
			}
			player := scope.Replay + "/player"
			replayed := listDependencies(t, "", goos, append(slices.Clone(tags), scope.ReplayTag))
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

// A release bind that depends on a package of core/replay, or embeds a file of a testdata folder, is refused; one that
// does neither is not. Each bind is a module of its own, named as the repository's, so the packages it names are
// where the check looks.
func TestAReleaseBindThatHoldsThePlayerOrACaseIsRefused(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		files map[string]string
		want  []string
	}{
		"a bind that imports the player": {
			files: map[string]string{
				"core/api/api.go":              "package api\n\nimport _ \"telephone.computer/core/replay/player\"\n",
				"core/replay/player/player.go": "package player\n",
			},
			want: []string{"depends on telephone.computer/core/replay/player"},
		},
		"a bind that embeds a case": {
			files: map[string]string{
				"core/api/api.go":              "package api\n\nimport _ \"embed\"\n\n//go:embed testdata/case.jsonl\nvar recording []byte\n",
				"core/api/testdata/case.jsonl": "{}\n",
			},
			want: []string{"embeds testdata/case.jsonl, in telephone.computer/core/api"},
		},
		"a bind that holds neither": {
			files: map[string]string{"core/api/api.go": "package api\n"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			test.files["go.mod"] = "module " + scope.Root + "\n\ngo 1.26\n"
			for file, content := range test.files {
				path := filepath.Join(dir, filepath.FromSlash(file))
				if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			if got := checkReleaseBind(listDependencies(t, dir, "ios", nil)); !slices.Equal(got, test.want) {
				t.Errorf("the check found %q; want %q", got, test.want)
			}
		})
	}
}

// checkReleaseBind returns what a release bind, the packages it depends on, must not hold: a package of core/replay or
// core/harness, and a file embedded from a testdata folder.
func checkReleaseBind(dependencies []*packages.Package) []string {
	var findings []string
	for _, pkg := range dependencies {
		if scope.IsUnder(pkg.PkgPath, scope.Replay) || scope.IsUnder(pkg.PkgPath, scope.Harness...) {
			findings = append(findings, "depends on "+pkg.PkgPath)
		}
		for _, file := range listTestdataFiles(pkg) {
			findings = append(findings, "embeds "+file+", in "+pkg.PkgPath)
		}
	}
	return findings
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

// listDependencies returns every package the bind in the module at dir ("" for the repository's) depends on, itself
// included, built for goos on arm64 with cgo, as gomobile builds it, and tags.
func listDependencies(t *testing.T, dir, goos string, tags []string) []*packages.Package {
	config := &packages.Config{
		Mode:       packages.NeedName | packages.NeedImports | packages.NeedDeps | packages.NeedEmbedFiles,
		Dir:        dir,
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
