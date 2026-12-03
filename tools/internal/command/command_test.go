package command_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// A shell reads FormatLine's line back as the words it was given, each that needs it quoted: an empty word, a space, a
// quote, a pipe in a regular expression, a variable and a glob; a plain word and an environment's pair stay bare.
func TestLineIsWhatAShellReadsBack(t *testing.T) {
	t.Parallel()
	words := []string{"GOWORK=go.work", "go", "test", "-run", "^(TestA|TestB)$", "", "a b", "it's", `a"b`, "$HOME",
		"*", "./tools/lint/reimpl"}
	line := command.FormatLine(words...)
	if want := "GOWORK=go.work go test -run '^(TestA|TestB)$' '' 'a b' 'it'\\''s' 'a\"b' '$HOME' '*' " +
		"./tools/lint/reimpl"; line != want {
		t.Errorf("FormatLine = %s; want %s", line, want)
	}
	out, err := command.CaptureOutput(t.Context(), command.Spec{}, "sh", "-c", `printf '%s\0' `+line)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00"); !slices.Equal(got, words) {
		t.Errorf("sh read %q back from %s; want %q", got, line, words)
	}
}

// Local is the list git itself gives for the variables that point it at a repository.
func TestLocalIsGits(t *testing.T) {
	t.Parallel()
	out, err := command.CaptureOutput(t.Context(), command.Spec{}, "git", "rev-parse", "--local-env-vars")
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
	env := command.ReadEnviron()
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
	outer := fixture.NewRepo(t)
	outer.Commit("One", nil)
	linked := filepath.Join(t.TempDir(), "linked")
	outer.RunGit("worktree", "add", "--quiet", "--detach", linked)
	gitDir, err := command.CaptureOutput(t.Context(), command.Spec{Dir: linked}, "git", "rev-parse", "--absolute-git-dir")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_DIR", strings.TrimSpace(string(gitDir)))
	inner := fixture.NewRepo(t)
	got, err := filepath.EvalSymlinks(inner.RunGit("rev-parse", "--absolute-git-dir"))
	if want, _ := filepath.EvalSymlinks(filepath.Join(inner.Dir, ".git")); err != nil || got != want {
		t.Errorf("git in %s used %s, %v; want its own %s", inner.Dir, got, err, want)
	}
	if bare := outer.RunGit("config", "--get", "core.bare"); bare != "false" {
		t.Errorf("the outer repository's core.bare is %q; want false", bare)
	}
}

func TestErrorCarriesStderrAndStatus(t *testing.T) {
	t.Parallel()
	err := command.Run(t.Context(), command.Spec{}, "sh", "-c", "echo said >&2; exit 3")
	var failed *command.Error
	if !errors.As(err, &failed) || failed.ReadExitCode() != 3 || failed.Stderr != "said" ||
		err.Error() != "sh -c echo said >&2; exit 3: exit status 3: said" {
		t.Fatalf("err = %v; want status 3 and stderr kept", err)
	}
	var taken strings.Builder
	err = command.Run(t.Context(), command.Spec{Stderr: &taken}, "sh", "-c", "echo said >&2; exit 1")
	if !errors.As(err, &failed) || failed.Stderr != "" || taken.String() != "said\n" {
		t.Fatalf("err = %v, stderr %q; want stderr where the caller took it", err, taken.String())
	}
	if err := command.Run(t.Context(), command.Spec{}, "no-such-program-here"); !errors.As(err, &failed) || failed.ReadExitCode() != -1 {
		t.Fatalf("err = %v; want a command that did not start", err)
	}
}

func TestOutputReadsStdinInDir(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	out, err := command.CaptureOutput(context.Background(), command.Spec{Dir: dir, Stdin: strings.NewReader("in"), Env: []string{"X=1"}},
		"sh", "-c", `printf '%s %s ' "$(cat)" "$X"; pwd -P`)
	real, _ := filepath.EvalSymlinks(dir)
	if err != nil || string(out) != "in 1 "+real+"\n" {
		t.Fatalf("CaptureOutput = %q, %v", out, err)
	}
	if !command.IsInstalled("sh") || command.IsInstalled("no-such-program-here") {
		t.Fatal("Installed is wrong about sh or a missing program")
	}
}

// A command whose context ended for a Stopped gets that signal, not a kill, and Run waits while it cleans up.
func TestAStoppedCommandGetsTheSignal(t *testing.T) {
	t.Parallel()
	args, ready, cleaned := fixture.MakeTermTrap(t)
	ctx, stop := context.WithCancelCause(t.Context())
	done := make(chan error)
	go func() { done <- command.Run(ctx, command.Spec{}, args[0], args[1:]...) }()
	ready()
	stop(command.Stopped{Signal: syscall.SIGTERM})
	err := <-done
	if !cleaned() {
		t.Fatalf("the command was not let clean up; Run returned %v", err)
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("Run returned %v; want the stop's context.Canceled, though the command exited 0", err)
	}
}
