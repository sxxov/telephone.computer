// Package workspace stands in for tools/internal/workspace, whose functions run go list in dir, and root.
package workspace

import "context"

func ListPackages(ctx context.Context, dir string, env []string, tests bool, patterns ...string) ([]any, error) {
	return nil, nil
}

func ListMatchedPackages(ctx context.Context, dir string, env []string, patterns ...string) ([]any, error) {
	return nil, nil
}

func ListUnanalysedPackages(ctx context.Context, root string, configurations []any, folders ...string) ([]any, error) {
	return nil, nil
}

// FindFolder runs no go list.
func FindFolder(file, rel string) (string, error) { return "", nil }
