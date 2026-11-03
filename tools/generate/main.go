// Command generate runs every code generator (buf generate, then sqlc), writing the gen/ directories. With --check it
// writes nothing and fails when any gen/ directory differs from what the generators would write now.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/command"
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
		return fmt.Errorf("%d generated files differ from their sources; run `mise run gen`", len(drift))
	}
	return nil
}

// templates are buf's generation templates: the product's, then the codegen fixture's, whose input is its own files.
var templates = []string{"buf.gen.yaml", "tools/codegen/fixture/buf.gen.yaml"}

// generate runs every generator, buf then sqlc, rooting their output at dir, or in the tree when dir is empty.
func generate(dir string) (err error) {
	// buf.gen.yaml runs tools/codegen as protoc-gen-telephone from PATH. It is built before buf runs: it links the
	// option types in shared/gen, which buf's clean deletes before any plugin starts.
	bin, err := os.MkdirTemp("", "generate-plugin-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(bin)) }()
	plugin := filepath.Join(bin, "protoc-gen-telephone")
	if err := command.Run(context.Background(), shown(""), "go", "build", "-o", plugin, "./tools/codegen"); err != nil {
		return err
	}
	path := "PATH=" + bin + string(os.PathListSeparator) + os.Getenv("PATH")
	for _, template := range templates {
		args := []string{"generate", "--template", template}
		if dir != "" {
			args = append(args, "--output", dir)
		}
		if err := command.Run(context.Background(), shown("", path), "buf", args...); err != nil {
			return err
		}
	}
	if dir == "" {
		return command.Run(context.Background(), shown(""), "sqlc", "generate")
	}
	return sqlcInto(dir)
}

// sqlcInto runs sqlc with its output rooted at dir. sqlc writes only where sqlc.yaml says, so it runs on a copy of its
// inputs (the config and every .sql file outside gen/), and what it writes under gen/ moves into dir.
func sqlcInto(dir string) (err error) {
	work, err := os.MkdirTemp("", "generate-sqlc-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(work)) }()
	inputs, err := lsFiles("sqlc.yaml", ":(glob)**/*.sql")
	if err != nil {
		return err
	}
	for _, rel := range inputs {
		if !inGen(rel) {
			if err := copyFile(rel, filepath.Join(work, rel)); err != nil {
				return err
			}
		}
	}
	if err := command.Run(context.Background(), shown(work), "sqlc", "generate"); err != nil {
		return err
	}
	return filepath.WalkDir(work, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(work, p)
		if err != nil || !inGen(filepath.ToSlash(rel)) {
			return err
		}
		return copyFile(p, filepath.Join(dir, rel))
	})
}

// shown is where a generator runs: in dir, or in the tree when dir is empty, with env added to the environment and its
// output shown.
func shown(dir string, env ...string) command.Spec {
	return command.Spec{Dir: dir, Env: env, Stdout: os.Stdout, Stderr: os.Stderr}
}

func copyFile(from, to string) error {
	b, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	return os.WriteFile(to, b, 0o644)
}

// genFiles lists the tree's files under any gen/ directory.
func genFiles() ([]string, error) { return lsFiles(":(glob)**/gen/**") }

// lsFiles lists the tree's files matching the pathspecs, tracked or not, outside the frozen v1 tree and outside
// testdata, where analyzers keep stubs of generated packages.
func lsFiles(pathspecs ...string) ([]string, error) {
	args := append([]string{"ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"}, pathspecs...)
	out, err := git.Raw("", nil, append(args, ":(exclude)packages", ":(exclude,glob)**/testdata/**")...)
	if err != nil {
		return nil, err
	}
	return strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 }), nil
}
