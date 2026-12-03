// Command generate runs every code generator (buf generate, sqlc, the server's .env.example from server/config, the
// design tokens: the apps' from schema/design, and the tokens generator's fixture, then SwiftLint's custom rules from
// tools/lint/swiftlint and the patched copies of upstream modules), writing the gen/ directories. With --check it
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

	"telephone.computer/server/config"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/files"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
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
	have, err := listGenFiles()
	if err != nil {
		return err
	}
	drift, err := compareGenerated(".", fresh, have)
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

// templates are buf's generation templates: the server API's, then the core API's, the server's own types' and the
// codegen fixture's, whose inputs leave privacy/v1/privacy.proto an import.
var templates = []string{
	"buf.gen.yaml", "buf.gen.core.yaml", "buf.gen.server.yaml", "tools/cmd/codegen/fixture/buf.gen.yaml",
}

// generate runs every generator, buf, sqlc, .env.example, the tokens, SwiftLint's rules, then the patched copies,
// rooting their output at dir, or in the tree when dir is empty.
func generate(dir string) (err error) {
	// buf.gen.yaml runs tools/cmd/codegen as protoc-gen-telephone from PATH. It is built before buf runs: it links the
	// option types in shared/gen and its own gen/, which buf's clean deletes before any plugin starts.
	bin, err := os.MkdirTemp("", "generate-plugin-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(bin)) }()
	plugin := filepath.Join(bin, "protoc-gen-telephone")
	if err := command.Run(context.Background(), makeShownSpec(""), "go", "build", "-o", plugin, "./tools/cmd/codegen"); err != nil {
		return err
	}
	path := "PATH=" + bin + string(os.PathListSeparator) + os.Getenv("PATH")
	for _, template := range templates {
		args := []string{"generate", "--template", template}
		if dir != "" {
			args = append(args, "--output", dir)
		}
		if err := command.Run(context.Background(), makeShownSpec("", path), "buf", args...); err != nil {
			return err
		}
	}
	if dir == "" {
		err = command.Run(context.Background(), makeShownSpec(""), "sqlc", "generate")
	} else {
		err = runSQLC(dir)
	}
	if err != nil {
		return err
	}
	if err := files.Write(filepath.Join(dir, envExample), []byte(config.FormatExample())); err != nil {
		return err
	}
	if err := generateTokens(dir); err != nil {
		return err
	}
	if err := writeSwiftlintRules(dir); err != nil {
		return err
	}
	if err := writeKeptNames(dir); err != nil {
		return err
	}
	return writePatchedModules(dir)
}

// envExample is the server's environment, every variable server/config reads, generated from config.FormatExample.
const envExample = "server/config/gen/.env.example"

// runSQLC runs sqlc with its output rooted at dir. sqlc writes only where sqlc.yaml says, so it runs on a copy of its
// inputs (the config and every .sql file outside gen/), and what it writes under gen/ moves into dir.
func runSQLC(dir string) (err error) {
	work, err := os.MkdirTemp("", "generate-sqlc-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(work)) }()
	inputs, err := runLsFiles("sqlc.yaml", ":(glob)**/*.sql")
	if err != nil {
		return err
	}
	for _, rel := range inputs {
		if !scope.IsInGen(rel) {
			if err := files.Copy(rel, filepath.Join(work, rel)); err != nil {
				return err
			}
		}
	}
	if err := command.Run(context.Background(), makeShownSpec(work), "sqlc", "generate"); err != nil {
		return err
	}
	return filepath.WalkDir(work, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(work, p)
		if err != nil || !scope.IsInGen(filepath.ToSlash(rel)) {
			return err
		}
		return files.Copy(p, filepath.Join(dir, rel))
	})
}

// makeShownSpec returns where a generator runs: in dir, or in the tree when dir is empty, with env added to the
// environment and its output shown.
func makeShownSpec(dir string, env ...string) command.Spec {
	return command.Spec{Dir: dir, Env: env, Stdout: os.Stdout, Stderr: os.Stderr}
}

// listGenFiles lists the tree's files under any gen/ directory.
func listGenFiles() ([]string, error) { return runLsFiles(":(glob)**/gen/**") }

// runLsFiles lists the tree's files matching the pathspecs, tracked or not, outside the frozen v1 tree and outside
// testdata, where analyzers keep stubs of generated packages.
func runLsFiles(pathspecs ...string) ([]string, error) {
	return git.ListFiles("", append(pathspecs, ":(exclude)packages", git.NoTestdata)...)
}
