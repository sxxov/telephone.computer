// Package licence checks what a build links against licence rules. The server's build links no GPL-family module:
// if it did, AGPL-3.0 §13 would oblige us to offer the server's source to everyone who uses it over the network.
package licence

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

// Rule forbids a module from a build. A Module ending in "-" forbids every module whose path starts with it.
type Rule struct {
	Module  string
	Licence string
	Why     string
}

// Server is what the server's build must never link. third_party/LICENSING.md points here, and the security engineer
// reviews every change to it.
var Server = []Rule{
	{
		Module:  "go.mau.fi/libsignal",
		Licence: "GPL-3.0",
		Why:     "whatsmeow's Signal protocol: linking it puts the server under the GPL",
	},
	{
		Module:  "go.mau.fi/mautrix-",
		Licence: "AGPL-3.0",
		Why:     "mautrix's network connectors (mautrix-whatsapp, mautrix-meta and the rest): AGPL-3.0 §13 would reach the server",
	},
	{
		Module:  "go.mau.fi/whatsmeow",
		Licence: "MPL-2.0, and it needs go.mau.fi/libsignal",
		Why:     "the WhatsApp protocol client: the server never speaks a network's protocol",
	},
}

// Package is one package of a build, as `go list -json` reports it.
type Package struct {
	ImportPath string
	Module     *struct{ Path string }
}

// Violation is a package of the build whose module a rule forbids.
type Violation struct {
	Package string
	Module  string
	Rule    Rule
}

func (v Violation) String() string {
	return fmt.Sprintf("%s links %s (%s): %s", v.Package, v.Module, v.Rule.Licence, v.Rule.Why)
}

// Check returns every package whose module a rule forbids.
func Check(packages []Package, rules []Rule) []Violation {
	var violations []Violation
	for _, pkg := range packages {
		if pkg.Module == nil {
			continue // the standard library
		}
		for _, rule := range rules {
			if matches(rule.Module, pkg.Module.Path) {
				violations = append(violations, Violation{Package: pkg.ImportPath, Module: pkg.Module.Path, Rule: rule})
			}
		}
	}
	return violations
}

func matches(rule, module string) bool {
	if strings.HasSuffix(rule, "-") {
		return strings.HasPrefix(module, rule)
	}
	return module == rule || strings.HasPrefix(module, rule+"/")
}

// ListArgs are the go command's arguments that list every package a build of patterns links: its exact import graph
// for the target in env, tests excluded because they do not ship.
func ListArgs(patterns ...string) []string {
	return append([]string{"list", "-deps", "-json=ImportPath,Module"}, patterns...)
}

// List runs `go list` in dir with env added to the environment, and returns the packages a build of patterns links.
func List(ctx context.Context, dir string, env []string, patterns ...string) ([]Package, error) {
	cmd := exec.CommandContext(ctx, "go", ListArgs(patterns...)...)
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
