package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
)

// Package is one package of a build, as `go list -json` reports it. A package of the standard library has no Module.
type Package struct {
	ImportPath string
	Module     *struct{ Path string }
}

// ListArgs are the go command's arguments that list every package a build of patterns links, its exact import graph
// for the target in the environment, with the packages their tests link when tests is set.
func ListArgs(tests bool, patterns ...string) []string {
	args := []string{"list", "-deps", "-json=ImportPath,Module"}
	if tests {
		args = append(args, "-test")
	}
	return append(args, patterns...)
}

// List runs `go list` in dir with env added to the environment, and returns the packages a build of patterns links,
// with those their tests link when tests is set.
func List(ctx context.Context, dir string, env []string, tests bool, patterns ...string) ([]Package, error) {
	cmd := exec.CommandContext(ctx, "go", ListArgs(tests, patterns...)...)
	cmd.Dir = dir
	cmd.Env = append(cmd.Environ(), env...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("go list: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	var packages []Package
	for decoder := json.NewDecoder(bytes.NewReader(out)); ; {
		var pkg Package
		if err := decoder.Decode(&pkg); errors.Is(err, io.EOF) {
			return packages, nil
		} else if err != nil {
			return nil, fmt.Errorf("go list output: %w", err)
		}
		packages = append(packages, pkg)
	}
}
