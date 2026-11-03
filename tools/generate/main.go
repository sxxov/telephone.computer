// Command generate runs every code generator, writing the gen/ directories. With --check it writes nothing and fails
// when any gen/ directory differs from what the generators would write now.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/git"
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
func generate(dir string) (err error) {
	// buf.gen.yaml runs tools/codegen as protoc-gen-telephone from PATH. It is built before buf runs: it links the
	// option types in shared/gen, which buf's clean deletes before any plugin starts.
	bin, err := os.MkdirTemp("", "generate-plugin-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(bin)) }()
	if err := command(nil, "go", "build", "-o", filepath.Join(bin, "protoc-gen-telephone"), "./tools/codegen"); err != nil {
		return err
	}
	args := []string{"generate"}
	if dir != "" {
		args = append(args, "--output", dir)
	}
	return command([]string{"PATH=" + bin + string(os.PathListSeparator) + os.Getenv("PATH")}, "buf", args...)
}

// command runs name in the tree, with env added to the environment.
func command(env []string, name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Env = append(os.Environ(), env...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("%s %s: %w", name, args[0], err)
	}
	return nil
}

// genFiles lists the tree's files under any gen/ directory, tracked or not, outside the frozen v1 tree and outside
// testdata, where analyzers keep stubs of generated packages.
func genFiles() ([]string, error) {
	out, err := git.Raw("", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
		":(glob)**/gen/**", ":(exclude)packages", ":(exclude,glob)**/testdata/**")
	if err != nil {
		return nil, err
	}
	return strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 }), nil
}
