package command_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
)

// Local is the list git itself gives for the variables that point it at a repository.
func TestLocalIsGits(t *testing.T) {
	t.Parallel()
	out, err := command.Output(t.Context(), command.Spec{}, "git", "rev-parse", "--local-env-vars")
	if err != nil {
		t.Fatal(err)
	}
	got := slices.Sorted(slices.Values(strings.Fields(string(out))))
	if want := slices.Sorted(slices.Values(command.Local)); !slices.Equal(got, want) {
		t.Fatalf("git rev-parse --local-env-vars = %q; Local = %q", got, want)
	}
}

func TestEnviron(t *testing.T) {
	t.Setenv("GIT_DIR", "/elsewhere/.git")
	t.Setenv("GIT_INDEX_FILE", "/elsewhere/index")
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	env := command.Environ()
	for _, entry := range env {
		if strings.HasPrefix(entry, "GIT_DIR=") || strings.HasPrefix(entry, "GIT_INDEX_FILE=") {
			t.Errorf("Environ kept %s", entry)
		}
	}
	if !slices.Contains(env, "GIT_CONFIG_GLOBAL="+os.DevNull) {
		t.Error("Environ dropped GIT_CONFIG_GLOBAL, which names no repository")
	}
}

// A command acts on its own folder's repository whatever the caller's environment names. git rebase --exec and git
// hooks export GIT_DIR; once, a check run that way let a test's git init reach a linked worktree's repository and mark
// it bare.
func TestGitActsOnItsOwnFolder(t *testing.T) {
	git := func(dir string, args ...string) string {
		t.Helper()
		spec := command.Spec{Dir: dir, Env: []string{"GIT_CONFIG_GLOBAL=" + os.DevNull, "GIT_CONFIG_NOSYSTEM=1"}}
		out, err := command.Output(t.Context(), spec, "git", args...)
		if err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(string(out))
	}
	outer := t.TempDir()
	git(outer, "init", "--quiet")
	git(outer, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "one")
	linked := filepath.Join(t.TempDir(), "linked")
	git(outer, "worktree", "add", "--quiet", "--detach", linked)
	t.Setenv("GIT_DIR", git(linked, "rev-parse", "--absolute-git-dir"))
	inner := t.TempDir()
	git(inner, "init", "--quiet")
	got, err := filepath.EvalSymlinks(git(inner, "rev-parse", "--absolute-git-dir"))
	if want, _ := filepath.EvalSymlinks(filepath.Join(inner, ".git")); err != nil || got != want {
		t.Errorf("git in %s used %s, %v; want its own %s", inner, got, err, want)
	}
	if bare := git(outer, "config", "--get", "core.bare"); bare != "false" {
		t.Errorf("the outer repository's core.bare is %q; want false", bare)
	}
}

func TestErrorCarriesStderrAndStatus(t *testing.T) {
	t.Parallel()
	err := command.Run(t.Context(), command.Spec{}, "sh", "-c", "echo said >&2; exit 3")
	var failed *command.Error
	if !errors.As(err, &failed) || failed.ExitCode() != 3 || failed.Stderr != "said" ||
		err.Error() != "sh -c echo said >&2; exit 3: exit status 3: said" {
		t.Fatalf("err = %v; want status 3 and stderr kept", err)
	}
	var taken strings.Builder
	err = command.Run(t.Context(), command.Spec{Stderr: &taken}, "sh", "-c", "echo said >&2; exit 1")
	if !errors.As(err, &failed) || failed.Stderr != "" || taken.String() != "said\n" {
		t.Fatalf("err = %v, stderr %q; want stderr where the caller took it", err, taken.String())
	}
	if err := command.Run(t.Context(), command.Spec{}, "no-such-program-here"); !errors.As(err, &failed) || failed.ExitCode() != -1 {
		t.Fatalf("err = %v; want a command that did not start", err)
	}
}

func TestOutputReadsStdinInDir(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	out, err := command.Output(context.Background(), command.Spec{Dir: dir, Stdin: strings.NewReader("in"), Env: []string{"X=1"}},
		"sh", "-c", `printf '%s %s ' "$(cat)" "$X"; pwd -P`)
	real, _ := filepath.EvalSymlinks(dir)
	if err != nil || string(out) != "in 1 "+real+"\n" {
		t.Fatalf("Output = %q, %v", out, err)
	}
	if !command.Installed("sh") || command.Installed("no-such-program-here") {
		t.Fatal("Installed is wrong about sh or a missing program")
	}
}
