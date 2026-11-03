// Package git runs git on the repository of the folder it runs in, and no other. A git hook or git rebase --exec
// exports the variables that tie git to one repository (GIT_DIR, GIT_INDEX_FILE and the rest of git rev-parse
// --local-env-vars), and a tool or test that passed them on would act on that repository instead; a test's git init
// once marked the shared repository bare that way. Every tool in tools/ runs git through here, and a test fails any
// other exec of git.
package git

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strings"
)

// Local are the variables git rev-parse --local-env-vars names: the ones that point git at a repository. A test holds
// the list to git's.
var Local = []string{
	"GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
	"GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE",
	"GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR",
}

// Environ is the process's environment without Local, for git and for any command that runs git in a folder of its
// own, such as a step in the gate's tree.
func Environ() []string {
	return slices.DeleteFunc(os.Environ(), func(entry string) bool {
		key, _, _ := strings.Cut(entry, "=")
		return slices.Contains(Local, key)
	})
}

// Command returns git with args, to run in dir (the working directory when "") with Environ and env added.
func Command(dir string, env []string, args ...string) *exec.Cmd {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(Environ(), env...)
	return cmd
}

// Raw runs git with args in dir and returns its output as it is, or an error carrying git's own message.
func Raw(dir string, args ...string) ([]byte, error) {
	cmd := Command(dir, nil, args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return out, nil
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
