// Command uncached stands in for tools/cmd/uncached, whose ListLoading runs go list in dir.
package main

import "context"

func ListLoading(ctx context.Context, dir string, env []string, patterns ...string) (map[string][]string, error) {
	return nil, nil
}

func main() {}
