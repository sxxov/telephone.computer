package fixture

import (
	"os"
	"strings"
	"testing"

	"telephone.computer/tools/internal/git"
)

// Repo is a git repository a test owns, in a folder of its own with main checked out. Its own configuration gives it an
// identity, no signing and no hooks, so code under test commits in it whatever the machine's configuration says, and
// the commands Repo runs itself shut the machine's global and system configuration out. Nothing touches the process's
// environment, so tests that use one run in parallel.
type Repo struct {
	// Dir is the repository's folder, its work tree.
	Dir string
	t   testing.TB
}

// isolated is added to the environment of every command Repo runs.
var isolated = []string{"GIT_CONFIG_GLOBAL=" + os.DevNull, "GIT_CONFIG_NOSYSTEM=1"}

// local is the repository's own configuration.
var local = [][2]string{
	{"user.name", "fixture"}, {"user.email", "fixture@example.invalid"},
	{"commit.gpgsign", "false"}, {"tag.gpgsign", "false"},
	{"core.hooksPath", os.DevNull}, {"gc.auto", "0"},
}

// NewRepo makes an empty repository with main checked out, in a temporary folder the test removes.
func NewRepo(t testing.TB) *Repo {
	t.Helper()
	return CreateRepo(t, t.TempDir())
}

// CreateRepo makes dir, a folder the test owns such as the one Lint gives its linter, an empty repository with main
// checked out; the files already there are untracked.
func CreateRepo(t testing.TB, dir string) *Repo {
	t.Helper()
	r := &Repo{Dir: dir, t: t}
	r.RunGit("init", "--quiet", "--initial-branch=main")
	for _, entry := range local {
		r.RunGit("config", "--local", entry[0], entry[1])
	}
	return r
}

// RunGit runs git with args in the repository and returns its output, trimmed. It fails the test on any error.
func (r *Repo) RunGit(args ...string) string {
	r.t.Helper()
	out, err := git.RunRaw(r.Dir, isolated, args...)
	if err != nil {
		r.t.Fatal(err)
	}
	return strings.TrimSpace(string(out))
}

// Commit writes files as Write does, stages every change in the work tree, commits it with message (an empty commit
// when nothing changed), and returns the commit's hash.
func (r *Repo) Commit(message string, files map[string]string) string {
	r.t.Helper()
	Write(r.t, r.Dir, files)
	r.RunGit("add", "--all")
	r.RunGit("commit", "--quiet", "--allow-empty", "--message", message)
	return r.RunGit("rev-parse", "HEAD")
}
