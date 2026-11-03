package main

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const config = "version: v2\nmodules:\n  - path: schema\nbreaking:\n  use: [WIRE_JSON]\n"

// TestMain drops the variables a git hook exports, which would point these throwaway repositories at the real one.
func TestMain(m *testing.M) {
	for _, name := range []string{"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"} {
		if err := os.Unsetenv(name); err != nil {
			panic(err)
		}
	}
	os.Exit(m.Run())
}

func proto(fields string) string {
	return "syntax = \"proto3\";\npackage x.v1;\nmessage M {\n" + fields + "}\n"
}

func TestRunFailsOnABreakingChange(t *testing.T) {
	repo := newRepo(t)
	commit(t, repo, map[string]string{"buf.yaml": config, "schema/x/v1/x.proto": proto("string a = 1;\nstring b = 2;\n")})
	put(t, repo, "schema/x/v1/x.proto", proto("string a = 1;\n"))
	var out strings.Builder
	if err := run(repo, &out, io.Discard); err == nil {
		t.Fatal("run() passed a deleted field")
	}
	if !strings.Contains(out.String(), `field "2" with name "b" on message "M" was deleted`) {
		t.Errorf("run() printed %q, want the deleted field named", out.String())
	}
}

func TestRunPassesAnAddedField(t *testing.T) {
	repo := newRepo(t)
	commit(t, repo, map[string]string{"buf.yaml": config, "schema/x/v1/x.proto": proto("string a = 1;\n")})
	put(t, repo, "schema/x/v1/x.proto", proto("string a = 1;\nstring b = 2;\n"))
	if err := run(repo, io.Discard, io.Discard); err != nil {
		t.Fatalf("run() = %v, want nil", err)
	}
}

func TestRunJudgesABranchOnItsOwnChanges(t *testing.T) {
	repo := newRepo(t)
	commit(t, repo, map[string]string{"buf.yaml": config, "schema/x/v1/x.proto": proto("string a = 1;\n")})
	inRepo(t, repo, "checkout", "-q", "-b", "topic")
	inRepo(t, repo, "checkout", "-q", "main")
	commit(t, repo, map[string]string{"schema/x/v1/x.proto": proto("string a = 1;\nstring b = 2;\n")})
	inRepo(t, repo, "checkout", "-q", "topic")
	if err := run(repo, io.Discard, io.Discard); err != nil {
		t.Fatalf("run() = %v: a field added on main after the fork is not a deletion on the branch", err)
	}
}

func TestRunPassesWhenTheBaseHasNoSchema(t *testing.T) {
	repo := newRepo(t)
	commit(t, repo, map[string]string{"readme.md": "x\n"})
	put(t, repo, "buf.yaml", config)
	put(t, repo, "schema/x/v1/x.proto", proto("string a = 1;\n"))
	var out strings.Builder
	if err := run(repo, &out, io.Discard); err != nil {
		t.Fatalf("run() = %v, want nil", err)
	}
	if !strings.Contains(out.String(), "has no schema") {
		t.Errorf("run() printed %q, want it to say the base has no schema", out.String())
	}
}

func newRepo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("buf"); err != nil {
		t.Fatal("buf is not on PATH; run the tests through mise")
	}
	repo := t.TempDir()
	inRepo(t, repo, "init", "-q", "-b", "main")
	return repo
}

func commit(t *testing.T, repo string, files map[string]string) {
	t.Helper()
	for rel, body := range files {
		put(t, repo, rel, body)
	}
	inRepo(t, repo, "add", "-A")
	inRepo(t, repo, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false",
		"commit", "-q", "--no-verify", "-m", "commit")
}

func put(t *testing.T, repo, rel, body string) {
	t.Helper()
	p := filepath.Join(repo, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func inRepo(t *testing.T, repo string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = repo
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}
