// Package git runs git on the repository of the folder it runs in, and no other, through tools/internal/command.
package git

import (
	"context"
	"slices"
	"strings"

	"telephone.computer/tools/internal/command"
)

// RunRaw runs git with args in dir (the working directory when "") and returns its output as it is, or an error
// carrying git's own message. env is added to git's environment, as command.Spec's Env is: configuration such as
// GIT_CONFIG_GLOBAL, never a variable that names another repository; nil adds nothing.
func RunRaw(dir string, env []string, args ...string) ([]byte, error) {
	return command.CaptureOutput(context.Background(), command.Spec{Dir: dir, Env: env}, "git", args...)
}

// RunOutput runs git with args in dir and returns its output trimmed of surrounding space.
func RunOutput(dir string, args ...string) (string, error) {
	out, err := RunRaw(dir, nil, args...)
	return strings.TrimSpace(string(out)), err
}

// Run runs git with args in dir for its effect.
func Run(dir string, args ...string) error {
	_, err := RunRaw(dir, nil, args...)
	return err
}

// FindCommonDir returns the absolute path of the git folder that dir's repository shares across its worktrees
// (--git-common-dir): the main checkout's .git, from the main checkout or any worktree.
func FindCommonDir(dir string) (string, error) {
	return RunOutput(dir, "rev-parse", "--path-format=absolute", "--git-common-dir")
}

// NoTestdata is the pathspec that leaves out every file under a testdata folder, where tests keep their fixtures and
// the go command builds nothing a package does not link.
const NoTestdata = ":(exclude,glob)**/testdata/**"

// ListFiles lists, in order, the files in dir's work tree that match pathspecs (every file when there are none), as git
// names them from dir: tracked files, and untracked files that git does not ignore. A tracked file deleted from the
// work tree is not listed, though git's index holds it until its deletion is staged, so a caller reads every file
// it is given.
func ListFiles(dir string, pathspecs ...string) ([]string, error) {
	return listExisting(dir, []string{"--cached", "--others", "--exclude-standard"}, pathspecs)
}

// ListTracked lists, in order, the tracked files in dir's work tree that match pathspecs, as ListFiles does.
func ListTracked(dir string, pathspecs ...string) ([]string, error) {
	return listExisting(dir, []string{"--cached"}, pathspecs)
}

// listExisting lists the files git ls-files lists with flags, but those deleted from the work tree.
func listExisting(dir string, flags, pathspecs []string) ([]string, error) {
	files, err := runLsFiles(dir, flags, pathspecs)
	if err != nil {
		return nil, err
	}
	deleted, err := runLsFiles(dir, []string{"--deleted"}, pathspecs)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(files, func(file string) bool {
		_, gone := slices.BinarySearch(deleted, file)
		return gone
	}), nil
}

func runLsFiles(dir string, flags, pathspecs []string) ([]string, error) {
	args := slices.Concat([]string{"ls-files", "-z"}, flags, []string{"--"}, pathspecs)
	out, err := RunRaw(dir, nil, args...)
	if err != nil {
		return nil, err
	}
	files := strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 })
	slices.Sort(files)
	return files, nil
}
