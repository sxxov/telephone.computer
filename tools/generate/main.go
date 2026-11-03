// Command generate runs every code generator, writing the gen/ directories. With --check it writes nothing and fails
// when any gen/ directory differs from what the generators would write now.
package main

import (
	"bytes"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func main() {
	check := flag.Bool("check", false, "write nothing; fail if any gen/ directory differs from fresh output")
	flag.Parse()
	if err := run(*check); err != nil {
		fmt.Fprintln(os.Stderr, "generate:", err)
		os.Exit(1)
	}
}

func run(check bool) (err error) {
	if !check {
		return generate("")
	}
	fresh, err := os.MkdirTemp("", "generate-check-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(fresh)) }()
	if err := generate(fresh); err != nil {
		return err
	}
	have, err := genFiles()
	if err != nil {
		return err
	}
	drift, err := compare(".", fresh, have)
	if err != nil {
		return err
	}
	for _, line := range drift {
		fmt.Println(line)
	}
	if len(drift) > 0 {
		return fmt.Errorf("%d generated files differ from schema/; run `mise run gen`", len(drift))
	}
	return nil
}

// generate runs every generator, rooting its output at dir, or in the tree when dir is empty.
func generate(dir string) error {
	args := []string{"generate"}
	if dir != "" {
		args = append(args, "--output", dir)
	}
	cmd := exec.Command("buf", args...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("buf generate: %w", err)
	}
	return nil
}

// genFiles lists the tree's files under any gen/ directory, tracked or not, outside the frozen v1 tree and outside
// testdata, where analyzers keep stubs of generated packages.
func genFiles() ([]string, error) {
	cmd := exec.Command("git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
		":(glob)**/gen/**", ":(exclude)packages", ":(exclude,glob)**/testdata/**")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("git ls-files: %w: %s", err, stderr.String())
	}
	return strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 }), nil
}
