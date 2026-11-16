// Command uncached stands in for tools/uncached, whose Loading runs go list in dir.
package main

import "context"

func Loading(ctx context.Context, dir string, env []string, patterns ...string) (map[string][]string, error) {
	return nil, nil
}

func main() {}
