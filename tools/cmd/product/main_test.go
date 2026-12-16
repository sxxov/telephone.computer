package main

import (
	"bytes"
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
			"BuildConfig.java": buildField(staging)}, nil, []string{"BuildConfig.java"}, 0},
		{"a build that carries another", map[string]string{"mise.toml": committed,
			"BuildConfig.java": buildField("https://elsewhere.example")}, nil, []string{"BuildConfig.java"}, 1},
		{"a mise.local.toml that sets another", map[string]string{"mise.toml": committed,
			"mise.local.toml":  "[env]\nTELEPHONE_SERVER = \"https://elsewhere.example\"\n",
			"BuildConfig.java": buildField("https://elsewhere.example")}, nil, []string{"BuildConfig.java"}, 1},
		{"a MISE_ENV profile that sets another", map[string]string{"mise.toml": committed,
			"mise.elsewhere.toml": "[env]\nTELEPHONE_SERVER = \"https://elsewhere.example\"\n",
			"BuildConfig.java":    buildField("https://elsewhere.example")}, []string{"MISE_ENV=elsewhere"},
			[]string{"BuildConfig.java"}, 1},
		{"a mise.local.toml that sets another, under -dry-run", map[string]string{"mise.toml": committed,
			"mise.local.toml":  "[env]\nTELEPHONE_SERVER = \"https://elsewhere.example\"\n",
			"BuildConfig.java": buildField(staging)}, nil, []string{"-dry-run", "BuildConfig.java"}, 0},
		{"a template in mise.toml", map[string]string{
			"mise.toml":        "[env]\nHOST = \"elsewhere.example\"\nTELEPHONE_SERVER = \"https://{{env.HOST}}\"\n",
			"BuildConfig.java": buildField("https://elsewhere.example")}, nil, []string{"BuildConfig.java"}, 1},
		{"a table in mise.toml", map[string]string{
			"mise.toml":        "[env]\nTELEPHONE_SERVER = { value = \"" + staging + "\" }\n",
			"BuildConfig.java": buildField(staging)}, nil, []string{"BuildConfig.java"}, 1},
		{"a dev build's loopback, in the dev task's environment", map[string]string{"mise.toml": committed,
			"BuildConfig.java": buildField("http://localhost:8787")}, []string{"TELEPHONE_SERVER=http://localhost:8787"},
			[]string{"-dev", "BuildConfig.java"}, 0},
		{"a build's loopback, in a dev task's environment", map[string]string{"mise.toml": committed,
			"BuildConfig.java": buildField("http://localhost:8787")}, []string{"TELEPHONE_SERVER=http://localhost:8787"},
			[]string{"BuildConfig.java"}, 1},
		{"a mise.toml that sets none", map[string]string{"mise.toml": "[env]\nOTHER = \"x\"\n",
			"BuildConfig.java": buildField(staging)}, nil, []string{"BuildConfig.java"}, 2},
		{"no mise.toml", map[string]string{"BuildConfig.java": buildField(staging)}, nil,
			[]string{"BuildConfig.java"}, 2},
		{"no product", map[string]string{"mise.toml": committed}, nil, nil, 2},
	} {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			dir := filepath.Join(root, "repo")
			fixture.Write(t, dir, c.files)
			var stdout, stderr bytes.Buffer
			env := append(mise.MakeIsolated(dir), c.env...)
			if exit := run(t.Context(), dir, env, c.args, &stdout, &stderr); exit != c.exit {
				t.Errorf("product %q exits %d; want %d\nstdout: %s\nstderr: %s", c.args, exit, c.exit,
					stdout.String(), stderr.String())
			}
		})
	}
}
