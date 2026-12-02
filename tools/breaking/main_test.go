package main

import (
	"io"
	"os"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

const (
	config = "version: v2\nmodules:\n  - path: schema\nbreaking:\n  use: [WIRE_JSON]\n"
	schema = "schema/x/v1/x.proto"
)

func formatProto(fields string) string {
	return "syntax = \"proto3\";\npackage x.v1;\nmessage M {\n" + fields + "}\n"
}

func TestRunFailsOnABreakingChange(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Schema", map[string]string{"buf.yaml": config, schema: formatProto("string a = 1;\nstring b = 2;\n")})
	fixture.Write(t, repo.Dir, map[string]string{schema: formatProto("string a = 1;\n")})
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
	repo.Commit("Schema", map[string]string{"buf.yaml": config, schema: formatProto("string a = 1;\n")})
	fixture.Write(t, repo.Dir, map[string]string{schema: formatProto("string a = 1;\nstring b = 2;\n")})
	if err := run(repo.Dir, io.Discard, io.Discard); err != nil {
		t.Fatalf("run() = %v, want nil", err)
	}
}

// The baseline resolves buf.yaml's deps from its own buf.lock, as the working tree does. The lock is the repository's,
// so buf finds its pinned commit in its module cache, filled before the Go tests run (mise.toml's check:test).
func TestRunComparesABaselineThatImportsADependency(t *testing.T) {
	t.Parallel()
	lock, err := os.ReadFile(fixture.FindOutside(t, "buf.lock"))
	if err != nil {
		t.Fatal(err)
	}
	validated := func(fields string) string {
		return "syntax = \"proto3\";\npackage x.v1;\nimport \"buf/validate/validate.proto\";\nmessage M {\n" +
			"string a = 1 [(buf.validate.field).string.min_len = 1];\n" + fields + "}\n"
	}
	deps := config + "deps:\n  - buf.build/bufbuild/protovalidate\n"
	for _, tc := range []struct {
		name, base, head, want string
	}{
		{name: "added field", base: "", head: "string b = 2;\n"},
		{name: "deleted field", base: "string b = 2;\n", head: "", want: `field "2" with name "b" on message "M" was deleted`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			repo := newRepo(t)
			repo.Commit("Schema", map[string]string{"buf.yaml": deps, "buf.lock": string(lock), schema: validated(tc.base)})
			fixture.Write(t, repo.Dir, map[string]string{schema: validated(tc.head)})
			var out, errs strings.Builder
			err := run(repo.Dir, &out, &errs)
			switch {
			case tc.want == "" && err != nil:
				t.Fatalf("run() = %v, printing %q%q; want nil", err, out.String(), errs.String())
			case tc.want != "" && (err == nil || !strings.Contains(out.String(), tc.want)):
				t.Fatalf("run() = %v, printing %q%q; want %q", err, out.String(), errs.String(), tc.want)
			}
		})
	}
}

func TestRunJudgesABranchOnItsOwnChanges(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Schema", map[string]string{"buf.yaml": config, schema: formatProto("string a = 1;\n")})
	repo.RunGit("switch", "--quiet", "--create", "topic")
	repo.RunGit("switch", "--quiet", "main")
	repo.Commit("Add b", map[string]string{schema: formatProto("string a = 1;\nstring b = 2;\n")})
	repo.RunGit("switch", "--quiet", "topic")
	if err := run(repo.Dir, io.Discard, io.Discard); err != nil {
		t.Fatalf("run() = %v: a field added on main after the fork is not a deletion on the branch", err)
	}
}

func TestRunPassesWhenTheBaseHasNoSchema(t *testing.T) {
	t.Parallel()
	repo := newRepo(t)
	repo.Commit("Readme", map[string]string{"readme.md": "x\n"})
	fixture.Write(t, repo.Dir, map[string]string{"buf.yaml": config, schema: formatProto("string a = 1;\n")})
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
	if !command.IsInstalled("buf") {
		t.Fatal("buf is not on PATH; run the tests through mise")
	}
	return fixture.NewRepo(t)
}
