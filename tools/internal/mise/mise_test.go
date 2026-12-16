package mise_test

import (
	"maps"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

// ListTasks lists what mise reads from the directory itself: tables, a bare [tasks] table, hidden tasks and task
// folders, each run entry as a script or tasks, and never a parent directory's tasks.
func TestTasks(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"mise.toml": "[tasks.parent]\nrun = \"echo parent\"\n",
		"repo/mise.toml": `[tasks]
inline = "echo inline"

[tasks."check:fmt"]
description = "Format"
depends = ["inline"]
run = ["go fmt", { task = "inline" }, { tasks = ["a", "b"] }]

[tasks.hidden]
hide = true
run = """
echo one
echo two
"""

[tasks.named]
file = "scripts/x.sh"
`,
		"repo/mise-tasks/folder": "#!/bin/sh\necho folder\n",
	})
	if err := os.Chmod(filepath.Join(root, "repo", "mise-tasks", "folder"), 0o755); err != nil {
		t.Fatal(err)
	}
	tasks, err := mise.ListTasks(t.Context(), filepath.Join(root, "repo"), mise.MakeIsolated(root))
	if err != nil {
		t.Fatal(err)
	}
	if names := slices.Sorted(maps.Keys(tasks)); !slices.Equal(names, []string{"check:fmt", "folder", "hidden", "inline", "named"}) {
		t.Fatalf("tasks %v; want the repository's five, not the parent's", names)
	}
	fmtTask := tasks["check:fmt"]
	want := []mise.Command{{Script: "go fmt"}, {Tasks: []string{"inline"}}, {Tasks: []string{"a", "b"}}}
	if fmtTask.Description != "Format" || !slices.Equal(fmtTask.Depends, []string{"inline"}) ||
		!slices.EqualFunc(fmtTask.Run, want, func(a, b mise.Command) bool {
			return a.Script == b.Script && slices.Equal(a.Tasks, b.Tasks)
		}) {
		t.Errorf("check:fmt = %+v", fmtTask)
	}
	if got := tasks["hidden"]; !got.Hide || len(got.Run) != 1 || got.Run[0].Script != "echo one\necho two\n" {
		t.Errorf("hidden = %+v", got)
	}
	if tasks["named"].File != "scripts/x.sh" || tasks["folder"].File == "" || tasks["inline"].File != "" {
		t.Errorf("files: named %q, folder %q, inline %q", tasks["named"].File, tasks["folder"].File, tasks["inline"].File)
	}
}

// ListGraph lists what mise run brings in for a task: the task, what its depends reach through each other and a glob,
// hidden or not, and never a task the glob does not match. A task mise does not have is an error.
func TestGraph(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"repo/mise.toml": `[tasks.check]
depends = ["check:*"]

[tasks."check:a"]
depends = ["build"]
run = "true"

[tasks."check:hidden"]
hide = true
run = "true"

[tasks."check:b:c"]
run = "true"

[tasks.build]
run = "true"

[tasks.other]
run = "true"
`})
	repo := filepath.Join(root, "repo")
	got, err := mise.ListGraph(t.Context(), repo, mise.MakeIsolated(repo), "check")
	if err != nil {
		t.Fatal(err)
	}
	if slices.Sort(got); !slices.Equal(got, []string{"build", "check", "check:a", "check:hidden"}) {
		t.Errorf("ListGraph(check) = %q; want check, the check:* tasks with one colon and build", got)
	}
	if got, err := mise.ListGraph(t.Context(), repo, mise.MakeIsolated(repo), "missing"); err == nil {
		t.Errorf("ListGraph(missing) = %q; want an error", got)
	}
}

// ReadEnv returns [env] as mise renders it, a template naming an earlier entry included, and a task's Env is its own
// table as written, its template unrendered.
func TestEnv(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"repo/mise.toml": `[env]
PORT = "8787"
URL = "http://localhost:{{env.PORT}}"

[tasks.dev]
env = { URL = "http://10.0.2.2:{{env.PORT}}" }
run = "true"
`})
	repo := filepath.Join(root, "repo")
	env, err := mise.ReadEnv(t.Context(), repo, mise.MakeIsolated(repo))
	if err != nil {
		t.Fatal(err)
	}
	if env["PORT"] != "8787" || env["URL"] != "http://localhost:8787" {
		t.Errorf("Env = %v; want PORT 8787 and URL http://localhost:8787", env)
	}
	tasks, err := mise.ListTasks(t.Context(), repo, mise.MakeIsolated(repo))
	if err != nil {
		t.Fatal(err)
	}
	if got := tasks["dev"].Env; !slices.Equal(got, []string{"URL=http://10.0.2.2:{{env.PORT}}"}) {
		t.Errorf("dev's Env = %q; want its table as written", got)
	}
}

// ReadVars returns [vars] as mise renders it, a template naming an earlier var included, and a task's run is as
// written, its templates unrendered.
func TestVars(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"repo/mise.toml": `[vars]
build = "xcodebuild build"
build_local = "{{vars.build}} URL=http://localhost:8787"

[tasks.dev]
run = "{{vars.build_local}}"
`})
	repo := filepath.Join(root, "repo")
	vars, err := mise.ReadVars(t.Context(), repo, mise.MakeIsolated(repo))
	if err != nil {
		t.Fatal(err)
	}
	if want := "xcodebuild build URL=http://localhost:8787"; vars["build_local"] != want {
		t.Errorf("ReadVars = %v; want build_local %q", vars, want)
	}
	tasks, err := mise.ListTasks(t.Context(), repo, mise.MakeIsolated(repo))
	if err != nil {
		t.Fatal(err)
	}
	if got := tasks["dev"].Run; len(got) != 1 || got[0].Script != "{{vars.build_local}}" {
		t.Errorf("dev's Run = %+v; want its line as written", got)
	}
}

// ReadSetting returns a key as the one file holds it, whatever a mise.local.toml or a MISE_ENV profile beside it sets,
// a template unrendered and a table as TOML; a key or a file it lacks is an error.
func TestSetting(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"repo/mise.toml":       "[env]\nURL = \"https://a.example\"\nPORT = \"{{env.HOME}}\"\nT = { value = \"x\" }\n",
		"repo/mise.local.toml": "[env]\nURL = \"https://local.example\"\n",
		"repo/mise.p.toml":     "[env]\nURL = \"https://profile.example\"\n",
	})
	repo := filepath.Join(root, "repo")
	env := append(mise.MakeIsolated(repo), "MISE_ENV=p")
	for key, want := range map[string]string{"env.URL": "https://a.example", "env.PORT": "{{env.HOME}}",
		"env.T": `value = "x"`} {
		if got, err := mise.ReadSetting(t.Context(), repo, env, "mise.toml", key); err != nil || got != want {
			t.Errorf("ReadSetting(%s) = %q, %v; want %q", key, got, err, want)
		}
	}
	if got, err := mise.ReadSetting(t.Context(), repo, env, "mise.toml", "env.MISSING"); err == nil {
		t.Errorf("ReadSetting(env.MISSING) = %q; want an error", got)
	}
	if got, err := mise.ReadSetting(t.Context(), repo, env, "missing.toml", "env.URL"); err == nil {
		t.Errorf("Setting in a missing file = %q; want an error", got)
	}
}

// MakeIsolated makes what lets mise read a tree checked out below another configuration: that tree's tasks alone,
// trusted.
func TestIsolated(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"tree/mise.toml": "[tasks.only]\nrun = \"true\"\n"})
	tree := filepath.Join(root, "tree")
	tasks, err := mise.ListTasks(t.Context(), tree, mise.MakeIsolated(tree))
	if err != nil || len(tasks) != 1 || tasks["only"].Run[0].Script != "true" {
		t.Fatalf("Tasks = %+v, %v; want the tree's one task", tasks, err)
	}
	if _, err := mise.ListTasks(t.Context(), filepath.Join(root, "missing"), nil); err == nil {
		t.Fatal("Tasks in a missing folder: no error")
	}
}

// ReadTask reads what reuse keys a task by: its folder, its sources with a template rendered, its outputs as a list or
// mise's stamp, and what it waits for.
func TestReadTaskReadsSourcesOutputsAndWaits(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"repo/mise.toml": `[tasks.first]
run = "true"

[tasks.listed]
dir = "sub"
sources = ["x/**/*", "!x/skip", "{{config_root}}/top.txt"]
outputs = []
wait_for = ["first"]
run = "true"

[tasks.stamped]
sources = ["a"]
run = "true"
`, "repo/sub/.keep": ""})
	repo := filepath.Join(root, "repo")
	listed, err := mise.ReadTask(t.Context(), repo, mise.MakeIsolated(repo), "listed")
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"x/**/*", "!x/skip", filepath.Join(mise.ResolvePath(repo), "top.txt")}; !slices.Equal(listed.Sources, want) {
		t.Errorf("listed's sources = %q; want %q, the template rendered", listed.Sources, want)
	}
	if listed.Outputs.Auto || len(listed.Outputs.Globs) != 0 || !slices.Equal(listed.WaitFor, []string{"first"}) {
		t.Errorf("listed = %+v; want no outputs, no stamp, waiting for first", listed)
	}
	stamped, err := mise.ReadTask(t.Context(), repo, mise.MakeIsolated(repo), "stamped")
	if err != nil {
		t.Fatal(err)
	}
	if !stamped.Outputs.Auto {
		t.Errorf("stamped's outputs = %+v; want mise's stamp, which skips a task whose sources are older", stamped.Outputs)
	}
}

// ResolvePath names a file through a linked folder as it names it through the folder itself, a file not made yet
// included, so two names of one task's folder compare equal.
func TestResolvePath(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"real/a.txt": ""})
	if err := os.Symlink(filepath.Join(root, "real"), filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"a.txt", "later/b.txt"} {
		if got, want := mise.ResolvePath(filepath.Join(root, "link", name)), mise.ResolvePath(filepath.Join(root, "real", name)); got != want {
			t.Errorf("ResolvePath(link/%s) = %s; want %s", name, got, want)
		}
	}
}
