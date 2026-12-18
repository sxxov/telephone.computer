package licence_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/workspace"
	"telephone.computer/tools/lint/licence"
)

func TestServerBuild(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		fixture string
		linked  []string // the forbidden modules the build links
	}{
		{fixture: "testdata/bad", linked: []string{"go.mau.fi/libsignal"}},
		{fixture: "testdata/good", linked: nil},
	} {
		t.Run(tc.fixture, func(t *testing.T) {
			t.Parallel()
			packages, err := workspace.ListPackages(t.Context(), fixture.PrepareListed(t, tc.fixture), driver.MakeFixtureEnv("-mod=mod"),
				false, "./...")
			if err != nil {
				t.Fatal(err)
			}
			var linked []string
			for _, v := range licence.Check(packages, licence.Server) {
				linked = append(linked, v.Module)
			}
			if !slices.Equal(linked, tc.linked) {
				t.Fatalf("forbidden modules linked: got %v, want %v", linked, tc.linked)
			}
		})
	}
}

func TestRules(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		module    string
		forbidden bool
	}{
		{module: "go.mau.fi/libsignal", forbidden: true},
		{module: "go.mau.fi/mautrix-whatsapp", forbidden: true},
		{module: "go.mau.fi/mautrix-meta", forbidden: true},
		{module: "go.mau.fi/whatsmeow", forbidden: true},
		{module: "go.mau.fi/libsignalish", forbidden: false},
		{module: "go.mau.fi/util", forbidden: false},
		{module: "maunium.net/go/mautrix", forbidden: false},
	} {
		packages := []workspace.Package{{ImportPath: tc.module + "/x", Module: &struct{ Path string }{tc.module}}}
		if got := len(licence.Check(packages, licence.Server)) > 0; got != tc.forbidden {
			t.Errorf("%s: forbidden %v, want %v", tc.module, got, tc.forbidden)
		}
	}
}

func TestCheckCgoReportsCOutsideTheAllowedPackages(t *testing.T) {
	t.Parallel()
	allowed := []string{"github.com/mattn/go-sqlite3", "go.mau.fi/webp"}
	cgoFiles := []string{"binding.go"}
	for _, tc := range []struct {
		path     string
		module   string
		cgoFiles []string
		want     []licence.CgoViolation
	}{
		{path: "runtime/cgo", cgoFiles: cgoFiles},
		{path: "github.com/mattn/go-sqlite3", module: "github.com/mattn/go-sqlite3", cgoFiles: cgoFiles},
		{path: "go.mau.fi/webp/internal/x", module: "go.mau.fi/webp", cgoFiles: cgoFiles},
		{
			path:     "example.com/newc",
			module:   "example.com/newc",
			cgoFiles: cgoFiles,
			want:     []licence.CgoViolation{{Package: "example.com/newc"}},
		},
		{path: "example.com/pure", module: "example.com/pure"},
	} {
		t.Run(tc.path, func(t *testing.T) {
			t.Parallel()
			pkg := workspace.Package{ImportPath: tc.path, CgoFiles: tc.cgoFiles}
			if tc.module != "" {
				pkg.Module = &struct{ Path string }{Path: tc.module}
			}
			if got := licence.CheckCgo([]workspace.Package{pkg}, allowed); !slices.Equal(got, tc.want) {
				t.Errorf("cgo violations: got %v, want %v", got, tc.want)
			}
		})
	}
}
