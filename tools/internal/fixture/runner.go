package fixture

import (
	"context"
	"testing"

	"telephone.computer/tools/internal/command"
)

// RunnerCall is a command that FakeRunner's runner took instead of running it.
type RunnerCall struct {
	// Dir is the folder it was to run in; "" is the working directory.
	Dir string
	// Args are its name, then its arguments.
	Args []string
	// Files are the files Dir held then, as ReadFiles returns them, or nil when Dir is "": the working directory is the
	// test's package, not a folder the test made.
	Files map[string]string
}

// FakeRunner returns a command.Runner that runs nothing: it appends each command it is given to *ran, and succeeds.
// The code under test calls it on the test's goroutine, since it fails the test when it cannot read the command's
// folder.
func FakeRunner(t testing.TB, ran *[]RunnerCall) command.Runner {
	return func(_ context.Context, spec command.Spec, name string, args ...string) error {
		c := RunnerCall{Dir: spec.Dir, Args: append([]string{name}, args...)}
		if spec.Dir != "" {
			c.Files = ReadFiles(t, spec.Dir)
		}
		*ran = append(*ran, c)
		return nil
	}
}
