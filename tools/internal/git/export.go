package git

import (
	"bytes"
	"context"
	"errors"
	"os"

	"telephone.computer/tools/internal/command"
)

// labelDigits is how many of a commit's hex digits label what is built from it.
const labelDigits = 12

// Commit is a commit resolved once, so the tree exported from it, its label and its subject name the same commit
// though its branch moves meanwhile.
type Commit struct {
	// Hash is its full hash, and Subject its message's first line.
	Hash, Subject string
}

// Resolve resolves rev, such as refs/heads/main or HEAD, in dir's repository to its commit.
func Resolve(dir, rev string) (Commit, error) {
	hash, err := Output(dir, "rev-parse", "--verify", rev+"^{commit}")
	if err != nil {
		return Commit{}, err
	}
	subject, err := Output(dir, "log", "-1", "--format=%s", hash, "--")
	return Commit{Hash: hash, Subject: subject}, err
}

// Label is the commit's first 12 hex digits, which label what is built from it, such as an image: fixed in length,
// whatever core.abbrev says or the repository grows to.
func (c Commit) Label() string { return c.Hash[:labelDigits] }

// Export writes the commit's tree, as committed, into a temporary folder of its own (git archive), calls use with that
// folder, and removes it once use returns. Nothing else of dir's work tree is in it: no edit, untracked file or other
// branch.
func (c Commit) Export(dir string, use func(tree string) error) (err error) {
	tree, err := os.MkdirTemp("", "export-"+c.Label()+"-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(tree)) }()
	tarball, err := Raw(dir, nil, "archive", "--format=tar", c.Hash)
	if err != nil {
		return err
	}
	spec := command.Spec{Dir: tree, Stdin: bytes.NewReader(tarball)}
	if err := command.Run(context.Background(), spec, "tar", "-xf", "-"); err != nil {
		return err
	}
	return use(tree)
}
