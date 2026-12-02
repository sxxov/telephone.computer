package git

import (
	"bytes"
	"context"
	"errors"
	"os"

	"telephone.computer/tools/internal/command"
)

// labelDigits is how many of a commit's hex digits name it in a label or a log line.
const labelDigits = 12

// ResolveCommitHash resolves rev, such as refs/heads/main or HEAD, in dir's repository to its commit's full hash.
func ResolveCommitHash(dir, rev string) (string, error) {
	return RunOutput(dir, "rev-parse", "--verify", rev+"^{commit}")
}

// FormatCommitLabel returns the first labelDigits hex digits of a commit's full hash, which name the commit in a label,
// such as an image's, or a log line: fixed in length, whatever core.abbrev says or the repository grows to.
func FormatCommitLabel(hash string) string { return hash[:labelDigits] }

// Commit is a commit resolved once, so the tree exported from it, its label and its subject name the same commit
// though its branch moves meanwhile.
type Commit struct {
	// Hash is its full hash, and Subject its message's first line.
	Hash, Subject string
}

// ResolveCommit resolves rev, as ResolveCommitHash does, to its commit.
func ResolveCommit(dir, rev string) (Commit, error) {
	hash, err := ResolveCommitHash(dir, rev)
	if err != nil {
		return Commit{}, err
	}
	subject, err := RunOutput(dir, "log", "-1", "--format=%s", hash, "--")
	return Commit{Hash: hash, Subject: subject}, err
}

// FormatLabel returns the commit's FormatCommitLabel.
func (c Commit) FormatLabel() string { return FormatCommitLabel(c.Hash) }

// Export writes the commit's tree, as committed, into a temporary folder of its own (git archive), calls use with that
// folder, and removes it once use returns. Nothing else of dir's work tree is in it: no edit, untracked file or other
// branch.
func (c Commit) Export(dir string, use func(tree string) error) (err error) {
	tree, err := os.MkdirTemp("", "export-"+c.FormatLabel()+"-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(tree)) }()
	tarball, err := RunRaw(dir, nil, "archive", "--format=tar", c.Hash)
	if err != nil {
		return err
	}
	spec := command.Spec{Dir: tree, Stdin: bytes.NewReader(tarball)}
	if err := command.Run(context.Background(), spec, "tar", "-xf", "-"); err != nil {
		return err
	}
	return use(tree)
}
