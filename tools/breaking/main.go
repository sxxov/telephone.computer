// Command breaking runs buf breaking against the schema at the commit where this branch left main. A branch is judged
// on its own changes, never on schema that reached main after it forked; on main itself the baseline is the last
// commit. The baseline is read from git directly, so the check needs no clone and no network.
package main

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

func main() {
	if err := run(".", os.Stdout, os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "breaking:", err)
		os.Exit(1)
	}
}

func run(dir string, stdout, stderr io.Writer) error {
	base, err := git(dir, "merge-base", "HEAD", "main")
	if err != nil {
		return err
	}
	config, err := git(dir, "ls-tree", "--name-only", base, "--", "buf.yaml")
	if err != nil {
		return err
	}
	if config == "" {
		_, err = fmt.Fprintf(stdout, "breaking: %.12s has no schema, so nothing can break\n", base)
		return err
	}
	archive := exec.Command("git", "archive", "--format=tar", base, "buf.yaml", "schema")
	archive.Dir = dir
	against, err := archive.Output()
	if err != nil {
		return fmt.Errorf("git archive %.12s: %w", base, err)
	}
	check := exec.Command("buf", "breaking", "--against", "-#format=tar")
	check.Dir = dir
	check.Stdin = bytes.NewReader(against)
	check.Stdout, check.Stderr = stdout, stderr
	if err := check.Run(); err != nil {
		return fmt.Errorf("buf breaking against %.12s: %w", base, err)
	}
	return nil
}

func git(dir string, args ...string) (string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, stderr.String())
	}
	return strings.TrimSpace(string(out)), nil
}
