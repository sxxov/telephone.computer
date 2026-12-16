package main

import (
	"archive/zip"
	"bytes"
	"maps"
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

// buildField returns a generated BuildConfig.java that carries server as its SERVER_URL.
func buildField(server string) string {
	return "package computer.telephone.app;\n\npublic final class BuildConfig {\n" +
		"  public static final String SERVER_URL = \"" + server + "\";\n}\n"
}

// variantConfig and variantAPK are a debug variant's BuildConfig.java and APK under a fixture's root, where AGP writes
// them (findAPK).
const (
	variantConfig = "app/build/generated/source/buildConfig/debug/computer/telephone/app/BuildConfig.java"
	variantAPK    = "app/build/outputs/apk/debug/app-debug.apk"
)

// makeAPK returns an APK whose native library holds marks.
func makeAPK(t *testing.T, marks ...[]byte) string {
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	library, err := writer.Create("lib/arm64-v8a/libgojni.so")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := library.Write(append([]byte("\x7fELF"), bytes.Join(marks, []byte{0})...)); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return archive.String()
}

// runProduct runs product with args over files, laid out under a fixture repository, in mise's isolated environment
// and env, and returns its exit and what it printed.
func runProduct(t *testing.T, files map[string]string, env, args []string) (int, string) {
	dir := filepath.Join(t.TempDir(), "repo")
	fixture.Write(t, dir, files)
	var stdout, stderr bytes.Buffer
	exit := run(t.Context(), dir, append(mise.MakeIsolated(dir), env...), args, &stdout, &stderr)
	return exit, stdout.String() + stderr.String()
}

// What counts as ours is mise.toml's own [env] TELEPHONE_SERVER: a mise.local.toml or a MISE_ENV profile beside it
// that sets another is refused, and so is a build that carries it, while the dev task's own environment, which sets
// the variable for its build, changes nothing. A mise.toml that sets none, or none at all, is exit 2.
func TestOursIsWhatMiseTomlSets(t *testing.T) {
	const committed = "[env]\nTELEPHONE_SERVER = \"" + staging + "\"\n"
	for _, c := range []struct {
		name  string
		files map[string]string
		env   []string
		args  []string
		exit  int
	}{
		{"a build that carries mise.toml's", map[string]string{"mise.toml": committed,
			variantConfig: buildField(staging)}, nil, []string{variantConfig}, 0},
		{"a build that carries another", map[string]string{"mise.toml": committed,
			variantConfig: buildField("https://elsewhere.example")}, nil, []string{variantConfig}, 1},
		{"a mise.local.toml that sets another", map[string]string{"mise.toml": committed,
			"mise.local.toml": "[env]\nTELEPHONE_SERVER = \"https://elsewhere.example\"\n",
			variantConfig:     buildField("https://elsewhere.example")}, nil, []string{variantConfig}, 1},
		{"a MISE_ENV profile that sets another", map[string]string{"mise.toml": committed,
			"mise.elsewhere.toml": "[env]\nTELEPHONE_SERVER = \"https://elsewhere.example\"\n",
			variantConfig:         buildField("https://elsewhere.example")}, []string{"MISE_ENV=elsewhere"},
			[]string{variantConfig}, 1},
		{"a mise.local.toml that sets another, under -dry-run", map[string]string{"mise.toml": committed,
			"mise.local.toml": "[env]\nTELEPHONE_SERVER = \"https://elsewhere.example\"\n",
			variantConfig:     buildField(staging)}, nil, []string{"-dry-run", variantConfig}, 0},
		{"a template in mise.toml", map[string]string{
			"mise.toml":   "[env]\nHOST = \"elsewhere.example\"\nTELEPHONE_SERVER = \"https://{{env.HOST}}\"\n",
			variantConfig: buildField("https://elsewhere.example")}, nil, []string{variantConfig}, 1},
		{"a table in mise.toml", map[string]string{
			"mise.toml":   "[env]\nTELEPHONE_SERVER = { value = \"" + staging + "\" }\n",
			variantConfig: buildField(staging)}, nil, []string{variantConfig}, 1},
		{"a dev build's loopback, in the dev task's environment", map[string]string{"mise.toml": committed,
			variantConfig: buildField("http://localhost:8787")}, []string{"TELEPHONE_SERVER=http://localhost:8787"},
			[]string{"-dev", variantConfig}, 0},
		{"a build's loopback, in a dev task's environment", map[string]string{"mise.toml": committed,
			variantConfig: buildField("http://localhost:8787")}, []string{"TELEPHONE_SERVER=http://localhost:8787"},
			[]string{variantConfig}, 1},
		{"a mise.toml that sets none", map[string]string{"mise.toml": "[env]\nOTHER = \"x\"\n",
			variantConfig: buildField(staging)}, nil, []string{variantConfig}, 2},
		{"no mise.toml", map[string]string{variantConfig: buildField(staging)}, nil,
			[]string{variantConfig}, 2},
		{"no product", map[string]string{"mise.toml": committed}, nil, nil, 2},
	} {
		t.Run(c.name, func(t *testing.T) {
			// Each build links the release core, so only its server decides.
			files := maps.Clone(c.files)
			files[variantAPK] = makeAPK(t, boundMark)
			if exit, printed := runProduct(t, files, c.env, c.args); exit != c.exit {
				t.Errorf("product %q exits %d; want %d\n%s", c.args, exit, c.exit, printed)
			}
		})
	}
}

// A build that links the replay build's core is refused unless -journey marks it a journey's, and a journey's build is
// refused unless it links that core and talks to this Mac's loopback alone; a build whose APK holds no bound core is
// refused whatever it is marked.
func TestOnlyAJourneysBuildLinksTheReplayCore(t *testing.T) {
	const committed = "[env]\nTELEPHONE_SERVER = \"" + staging + "\"\n"
	loopback := []string{"TELEPHONE_SERVER=http://localhost:8787"}
	for _, c := range []struct {
		name   string
		server string
		core   [][]byte
		env    []string
		args   []string
		exit   int
	}{
		{"a release build of the release core", staging, [][]byte{boundMark}, nil, []string{variantConfig}, 0},
		{"a release build of the replay core", staging, [][]byte{boundMark, replayMark}, nil, []string{variantConfig}, 1},
		{"a dev build of the replay core", "http://localhost:8787", [][]byte{boundMark, replayMark}, loopback,
			[]string{"-dev", variantConfig}, 1},
		{"a journey's build of the replay core", "http://localhost:8787", [][]byte{boundMark, replayMark}, loopback,
			[]string{"-journey", variantConfig}, 0},
		{"a journey's build of the release core", "http://localhost:8787", [][]byte{boundMark}, loopback,
			[]string{"-journey", variantConfig}, 1},
		{"a journey's build that talks to staging", staging, [][]byte{boundMark, replayMark}, nil,
			[]string{"-journey", variantConfig}, 1},
		{"a build whose APK holds no bound core", staging, nil, nil, []string{variantConfig}, 1},
		{"a journey's build whose APK holds no bound core", "http://localhost:8787", nil, loopback,
			[]string{"-journey", variantConfig}, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			files := map[string]string{"mise.toml": committed, variantConfig: buildField(c.server),
				variantAPK: makeAPK(t, c.core...)}
			if exit, printed := runProduct(t, files, c.env, c.args); exit != c.exit {
				t.Errorf("product %q exits %d; want %d\n%s", c.args, exit, c.exit, printed)
			}
		})
	}
}
