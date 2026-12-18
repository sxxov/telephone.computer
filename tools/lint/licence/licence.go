// Package licence checks what a build links against licence rules and checks the C the apps' build links.
// The server's build links no GPL-family module: if it did, AGPL-3.0 §13 would oblige us to offer the server's
// source to everyone who uses it over the network.
package licence

import (
	"fmt"
	"strings"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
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
func Check(packages []workspace.Package, rules []Rule) []Violation {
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
	return scope.IsWithin(module, rule)
}

// CgoViolation is a package of the apps' build that holds C no proposal admits.
type CgoViolation struct{ Package string }

func (v CgoViolation) String() string {
	return fmt.Sprintf("%s holds C, which the apps take only by proposal: name it in scope.Cgo with its proposal", v.Package)
}

// CheckCgo returns every package outside the standard library that holds C and lies under none of allowed.
func CheckCgo(packages []workspace.Package, allowed []string) []CgoViolation {
	var violations []CgoViolation
	for _, pkg := range packages {
		if pkg.Module == nil || len(pkg.CgoFiles) == 0 || scope.IsUnder(pkg.ImportPath, allowed...) {
			continue
		}
		violations = append(violations, CgoViolation{Package: pkg.ImportPath})
	}
	return violations
}
