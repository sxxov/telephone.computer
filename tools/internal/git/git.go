// Package git runs git on the repository of the folder it runs in, and no other, through tools/internal/command.
package git

import (
	"context"
	"strings"

	"telephone.computer/tools/internal/command"
)

// Raw runs git with args in dir (the working directory when "") and returns its output as it is, or an error
// carrying git's own message.
func Raw(dir string, args ...string) ([]byte, error) {
	return command.Output(context.Background(), command.Spec{Dir: dir}, "git", args...)
}

// Output runs git with args in dir and returns its output trimmed of surrounding space.
func Output(dir string, args ...string) (string, error) {
	out, err := Raw(dir, args...)
	return strings.TrimSpace(string(out)), err
}

// Run runs git with args in dir for its effect.
func Run(dir string, args ...string) error {
	_, err := Raw(dir, args...)
	return err
}
