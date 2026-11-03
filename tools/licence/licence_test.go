package licence_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/licence"
)

// fixtureEnv lists a fixture module on its own: no workspace, no network, the local toolchain.
var fixtureEnv = []string{"GOWORK=off", "GOFLAGS=-mod=mod", "GOPROXY=off", "GOTOOLCHAIN=local"}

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
			packages, err := licence.List(t.Context(), tc.fixture, fixtureEnv, "./...")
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
		packages := []licence.Package{{ImportPath: tc.module + "/x", Module: &struct{ Path string }{tc.module}}}
		if got := len(licence.Check(packages, licence.Server)) > 0; got != tc.forbidden {
			t.Errorf("%s: forbidden %v, want %v", tc.module, got, tc.forbidden)
		}
	}
}
