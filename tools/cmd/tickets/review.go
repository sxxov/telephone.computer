package main

import (
	"fmt"
	"maps"
	"path"
	"slices"
	"strings"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
)

// The roles that review a branch before its gate (proposal 0028).
const (
	securityReviewer    = "security-engineer"
	conformanceReviewer = "conformance-reviewer"
)

// blockingSecurity is how a ticket's with line asks for the security engineer's review whatever its branch changes,
// beside a with line's plain reviewer, which asks only to be consulted.
const blockingSecurity = securityReviewer + " (blocking"

// goModules are the names of a Go module's files that pin what it builds with, which a change reviews as a bump.
var goModules = []string{"go.mod", "go.sum"}

// chooseReviewer names the one role that reviews t's branch before its gate, given the files the branch changes: the
// security engineer when one is a custody file (scope.IsCustodyFile) or t's with line asks for it (blockingSecurity);
// else the conformance reviewer for high-risk tickets or changes that require review regardless of ticket risk.
func chooseReviewer(t Ticket, changed []string) string {
	switch {
	case strings.Contains(t.Fields["with"], blockingSecurity) || slices.ContainsFunc(changed, scope.IsCustodyFile):
		return securityReviewer
	case t.Fields["risk"] == riskHigh || slices.ContainsFunc(changed, requiresReview):
		return conformanceReviewer
	}
	return ""
}

func requiresReview(file string) bool {
	return slices.Contains(goModules, path.Base(file)) || strings.HasPrefix(file, "schema/") ||
		(strings.HasSuffix(file, ".sql") && (strings.HasPrefix(file, "core/store/") || strings.HasPrefix(file, "server/store/")))
}

// listChanged lists the files branch changes since it left main, from the root of the repository in root, less the
// generated copies in third_party/gen; no branch changes nothing. A rename lists both its names, since a file moved out
// of custody changes custody as one edited there does.
func listChanged(root, branch string) ([]string, error) {
	if branch == "" {
		return nil, nil
	}
	out, err := git.RunRaw(root, nil, "diff", "--name-only", "--no-renames", "-z", "main..."+branch, "--", ".",
		":!third_party/gen")
	if err != nil {
		return nil, fmt.Errorf("the files %s changes: %w", branch, err)
	}
	return strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 }), nil
}

// addReview returns queue's tickets, each with a copy of its fields that names its reviewer under "review".
func addReview(root string, queue []Ticket) ([]Ticket, error) {
	out := make([]Ticket, 0, len(queue))
	for _, t := range queue {
		files, err := listChanged(root, t.Fields["branch"])
		if err != nil {
			return nil, fmt.Errorf("%s: %w", t.readID(), err)
		}
		fields := maps.Clone(t.Fields)
		fields["review"] = chooseReviewer(t, files)
		out = append(out, Ticket{Fields: fields, Body: t.Body})
	}
	return out, nil
}
