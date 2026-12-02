// Command breaking runs buf breaking on schema/ against the schema at the commit where this branch left main. A branch
// is judged on its own changes, never on schema that reached main after it forked. On main itself HEAD is that commit,
// so the check judges what is not yet committed, as it does before each commit; the gate's tree is main plus the
// branches it gates, so there the baseline is main's tip. The baseline is read from git directly, so the check needs no
// clone and no network: its buf.lock pins buf.yaml's deps, which buf reads from the module cache that buf lint fills.
package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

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
	base, err := git.RunOutput(dir, "merge-base", "HEAD", "main")
	if err != nil {
		return err
	}
	// buf.lock comes with buf.yaml, or the baseline cannot resolve the deps its schema imports. A base from before the
	// first dep has none, and git archive fails on a path the commit lacks, so only the files the base holds go in.
	listed, err := git.RunOutput(dir, "ls-tree", "--name-only", base, "--", "buf.yaml", "buf.lock")
	if err != nil {
		return err
	}
	configs := strings.Fields(listed)
	if !slices.Contains(configs, "buf.yaml") {
		_, err = fmt.Fprintf(stdout, "breaking: %s has no schema, so nothing can break\n", git.FormatCommitLabel(base))
		return err
	}
	against, err := git.RunRaw(dir, nil, append([]string{"archive", "--format=tar", base, "schema"}, configs...)...)
	if err != nil {
		return err
	}
	// Only the schema module is a contract; other modules in buf.yaml (the codegen plugin's fixture) are test input.
	spec := command.Spec{Dir: dir, Stdin: bytes.NewReader(against), Stdout: stdout, Stderr: stderr}
	args := []string{"breaking", "schema", "--against", "-#format=tar,subdir=schema"}
	if err := command.Run(context.Background(), spec, "buf", args...); err != nil {
		return fmt.Errorf("against %s: %w", git.FormatCommitLabel(base), err)
	}
	return nil
}
