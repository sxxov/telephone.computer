// Command breaking runs buf breaking on schema/ against the schema at the commit where this branch left main. A branch is judged
// on its own changes, never on schema that reached main after it forked; on main itself the baseline is the last
// commit. The baseline is read from git directly, so the check needs no clone and no network.
package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/git"
)

func main() {
	if err := run(".", os.Stdout, os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "breaking:", err)
		os.Exit(1)
	}
}

func run(dir string, stdout, stderr io.Writer) error {
	base, err := git.Output(dir, "merge-base", "HEAD", "main")
	if err != nil {
		return err
	}
	config, err := git.Output(dir, "ls-tree", "--name-only", base, "--", "buf.yaml")
	if err != nil {
		return err
	}
	if config == "" {
		_, err = fmt.Fprintf(stdout, "breaking: %.12s has no schema, so nothing can break\n", base)
		return err
	}
	against, err := git.Raw(dir, nil, "archive", "--format=tar", base, "buf.yaml", "schema")
	if err != nil {
		return err
	}
	// Only the schema module is a contract; other modules in buf.yaml (the codegen plugin's fixture) are test input.
	spec := command.Spec{Dir: dir, Stdin: bytes.NewReader(against), Stdout: stdout, Stderr: stderr}
	args := []string{"breaking", "schema", "--against", "-#format=tar,subdir=schema"}
	if err := command.Run(context.Background(), spec, "buf", args...); err != nil {
		return fmt.Errorf("against %.12s: %w", base, err)
	}
	return nil
}
