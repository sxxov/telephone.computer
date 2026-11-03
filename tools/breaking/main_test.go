package main

import (
	"io"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

const (
	config = "version: v2\nmodules:\n  - path: schema\nbreaking:\n  use: [WIRE_JSON]\n"
	schema = "schema/x/v1/x.proto"
)

func proto(fields string) string {
	return "syntax = \"proto3\";\npackage x.v1;\nmessage M {\n" + fields + "}\n"
}

func TestRunFailsOnABreakingChange(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Schema", map[string]string{"buf.yaml": config, schema: proto("string a = 1;\nstring b = 2;\n")})
	fixture.Write(t, repo.Dir, map[string]string{schema: proto("string a = 1;\n")})
	var out strings.Builder
	if err := run(repo.Dir, &out, io.Discard); err == nil {
		t.Fatal("run() passed a deleted field")
	}
	if !strings.Contains(out.String(), `field "2" with name "b" on message "M" was deleted`) {
		t.Errorf("run() printed %q, want the deleted field named", out.String())
	}
}

func TestRunPassesAnAddedField(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Schema", map[string]string{"buf.yaml": config, schema: proto("string a = 1;\n")})
	fixture.Write(t, repo.Dir, map[string]string{schema: proto("string a = 1;\nstring b = 2;\n")})
	if err := run(repo.Dir, io.Discard, io.Discard); err != nil {
		t.Fatalf("run() = %v, want nil", err)
	}
}

func TestRunJudgesABranchOnItsOwnChanges(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Schema", map[string]string{"buf.yaml": config, schema: proto("string a = 1;\n")})
	repo.Git("switch", "--quiet", "--create", "topic")
	repo.Git("switch", "--quiet", "main")
	repo.Commit("Add b", map[string]string{schema: proto("string a = 1;\nstring b = 2;\n")})
	repo.Git("switch", "--quiet", "topic")
	if err := run(repo.Dir, io.Discard, io.Discard); err != nil {
		t.Fatalf("run() = %v: a field added on main after the fork is not a deletion on the branch", err)
	}
}

func TestRunPassesWhenTheBaseHasNoSchema(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Readme", map[string]string{"readme.md": "x\n"})
	fixture.Write(t, repo.Dir, map[string]string{"buf.yaml": config, schema: proto("string a = 1;\n")})
	var out strings.Builder
	if err := run(repo.Dir, &out, io.Discard); err != nil {
		t.Fatalf("run() = %v, want nil", err)
	}
	if !strings.Contains(out.String(), "has no schema") {
		t.Errorf("run() printed %q, want it to say the base has no schema", out.String())
	}
}

func newRepo(t *testing.T) *fixture.Repo {
	t.Helper()
	if !command.Installed("buf") {
		t.Fatal("buf is not on PATH; run the tests through mise")
	}
	return fixture.NewRepo(t)
}
