package main

import (
	"io"
	"os"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

const config = "version: v2\nmodules:\n  - path: schema\nbreaking:\n  use: [WIRE_JSON]\n"

func proto(fields string) string {
	return "syntax = \"proto3\";\npackage x.v1;\nmessage M {\n" + fields + "}\n"
}

func TestRunFailsOnABreakingChange(t *testing.T) {
	repo := newRepo(t)
	commit(t, repo, map[string]string{"buf.yaml": config, "schema/x/v1/x.proto": proto("string a = 1;\nstring b = 2;\n")})
	fixture.Write(t, repo, map[string]string{"schema/x/v1/x.proto": proto("string a = 1;\n")})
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
	fixture.Write(t, repo, map[string]string{"schema/x/v1/x.proto": proto("string a = 1;\nstring b = 2;\n")})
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
	fixture.Write(t, repo, map[string]string{"buf.yaml": config, "schema/x/v1/x.proto": proto("string a = 1;\n")})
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
	if !command.Installed("buf") {
		t.Fatal("buf is not on PATH; run the tests through mise")
	}
	repo := t.TempDir()
	inRepo(t, repo, "init", "-q", "-b", "main")
	return repo
}

func commit(t *testing.T, repo string, files map[string]string) {
	t.Helper()
	fixture.Write(t, repo, files)
	inRepo(t, repo, "add", "-A")
	inRepo(t, repo, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false",
		"commit", "-q", "--no-verify", "-m", "commit")
}

func inRepo(t *testing.T, repo string, args ...string) {
	t.Helper()
	spec := command.Spec{Dir: repo, Env: []string{"GIT_CONFIG_GLOBAL=" + os.DevNull, "GIT_CONFIG_NOSYSTEM=1"}}
	if err := command.Run(t.Context(), spec, "git", args...); err != nil {
		t.Fatal(err)
	}
}
