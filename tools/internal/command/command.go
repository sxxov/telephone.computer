// Package command starts every command the tools run, and is the one package that may import os/exec (a depguard
// rule in .golangci.yml). Each command gets the process's environment without the variables that tie git to one
// repository: a git hook or git rebase --exec exports GIT_DIR, GIT_INDEX_FILE and the rest of git rev-parse
// --local-env-vars, and a command that inherited them would act on that repository instead of its folder's. A test's
// git init once marked the shared repository bare that way. An error names the command and carries what it wrote to
// stderr, unless the caller took stderr itself.
package command

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"syscall"
)

// Local are the variables git rev-parse --local-env-vars names: the ones that point git at a repository. A test holds
// the list to git's.
var Local = []string{
	"GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
	"GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE",
	"GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR",
}

// ReadEnviron reads the process's environment without Local.
func ReadEnviron() []string {
	return slices.DeleteFunc(os.Environ(), func(entry string) bool {
		key, _, _ := strings.Cut(entry, "=")
		return slices.Contains(Local, key)
	})
}

// Spec is where a command runs and what it is connected to.
type Spec struct {
	// Dir is the folder it runs in; "" is the working directory.
	Dir string
	// Env is added to ReadEnviron's; a later entry for a key wins.
	Env []string
	// Stdin is its input; nil is none.
	Stdin io.Reader
	// Stdout and Stderr take its output. Run discards a nil Stdout; a nil Stderr is kept for the error.
	Stdout, Stderr io.Writer
}

// Error is a command that could not start or did not succeed.
type Error struct {
	// Args are the command's name and arguments.
	Args []string
	// Err is why: it did not start, or it exited with a failing status.
	Err error
	// Stderr is what it wrote to stderr, trimmed, when the runner kept it.
	Stderr string
}

func (e *Error) Error() string {
	msg := strings.Join(e.Args, " ") + ": " + e.Err.Error()
	if e.Stderr != "" {
		msg += ": " + e.Stderr
	}
	return msg
}

func (e *Error) Unwrap() error { return e.Err }

// ReadExitCode returns the status the command exited with, or -1 when it did not start or was killed.
func (e *Error) ReadExitCode() int {
	var exit *exec.ExitError
	if errors.As(e.Err, &exit) {
		return exit.ExitCode()
	}
	return -1
}

// plainPattern matches a word a shell reads as itself, with no quotes.
var plainPattern = regexp.MustCompile(`^[A-Za-z0-9_./=:,@%+-]+$`)

// FormatLine writes a command's words, an environment's NAME=value pairs before them if any, as one line a shell reads
// back as those words: each word that is not plain in single quotes. A tool prints it for -dry-run and -verbose.
func FormatLine(words ...string) string {
	quoted := make([]string, len(words))
	for i, word := range words {
		quoted[i] = word
		if !plainPattern.MatchString(word) {
			quoted[i] = "'" + strings.ReplaceAll(word, "'", `'\''`) + "'"
		}
	}
	return strings.Join(quoted, " ")
}

// Runner runs a command as Run does. A tool that takes one is given Run, and its test a fake that runs nothing
// (fixture.FakeRunner).
type Runner func(ctx context.Context, spec Spec, name string, args ...string) error

// Stopped is why a context ended when a signal stopped the process that runs a command, as context.Cause gives it:
// Run passes the signal on, so the command shuts down as it would have had the signal reached it alone.
type Stopped struct{ Signal os.Signal }

func (s Stopped) Error() string { return "stopped by " + s.Signal.String() }

// ReadStoppedExit returns the exit code for the signal that stopped the process, when ctx ended for a Stopped: 128
// plus its number, as a shell reports a command a signal ended.
func ReadStoppedExit(ctx context.Context) (int, bool) {
	var stop Stopped
	if !errors.As(context.Cause(ctx), &stop) {
		return 0, false
	}
	if number, ok := stop.Signal.(syscall.Signal); ok {
		return 128 + int(number), true
	}
	return 1, true
}

// Run runs name with args as spec says, and waits for it. When ctx ends, Run kills the command; when it ended for a
// Stopped, Run sends the command that signal instead, and waits for it to exit.
func Run(ctx context.Context, spec Spec, name string, args ...string) error {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Cancel = func() error {
		var stopped Stopped
		if errors.As(context.Cause(ctx), &stopped) {
			return cmd.Process.Signal(stopped.Signal)
		}
		return cmd.Process.Kill()
	}
	cmd.Dir, cmd.Env, cmd.Stdin, cmd.Stdout = spec.Dir, append(ReadEnviron(), spec.Env...), spec.Stdin, spec.Stdout
	var stderr bytes.Buffer
	cmd.Stderr = spec.Stderr
	if spec.Stderr == nil {
		cmd.Stderr = &stderr
	}
	if err := cmd.Run(); err != nil {
		return &Error{Args: append([]string{name}, args...), Err: err, Stderr: strings.TrimSpace(stderr.String())}
	}
	return nil
}

// CaptureOutput runs name with args as spec says, and returns what it wrote to stdout; spec.Stdout is not used.
func CaptureOutput(ctx context.Context, spec Spec, name string, args ...string) ([]byte, error) {
	var stdout bytes.Buffer
	spec.Stdout = &stdout
	err := Run(ctx, spec, name, args...)
	return stdout.Bytes(), err
}

// IsInstalled reports whether name is a program on PATH.
func IsInstalled(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}
