// Package workspace stands in for tools/workspace, whose functions run go list in dir, and root.
package workspace

import "context"

func List(ctx context.Context, dir string, env []string, tests bool, patterns ...string) ([]any, error) {
	return nil, nil
}

func Matched(ctx context.Context, dir string, env []string, patterns ...string) ([]any, error) {
	return nil, nil
}

func Unanalysed(ctx context.Context, root string, configurations []any, folders ...string) ([]any, error) {
	return nil, nil
}

// Folder runs no go list.
func Folder(file, rel string) (string, error) { return "", nil }
