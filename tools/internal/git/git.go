// Package git runs git on the repository of the folder it runs in, and no other, through tools/internal/command.
package git

import (
	"context"
	"strings"

	"telephone.computer/tools/internal/command"
)

// Raw runs git with args in dir (the working directory when "") and returns its output as it is, or an error
// carrying git's own message. env is added to git's environment, as command.Spec's Env is: configuration such as
// GIT_CONFIG_GLOBAL, never a variable that names another repository; nil adds nothing.
func Raw(dir string, env []string, args ...string) ([]byte, error) {
	return command.Output(context.Background(), command.Spec{Dir: dir, Env: env}, "git", args...)
}

// Output runs git with args in dir and returns its output trimmed of surrounding space.
func Output(dir string, args ...string) (string, error) {
	out, err := Raw(dir, nil, args...)
	return strings.TrimSpace(string(out)), err
}

// Run runs git with args in dir for its effect.
func Run(dir string, args ...string) error {
	_, err := Raw(dir, nil, args...)
	return err
}
