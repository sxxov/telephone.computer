// Package fixture stands in for tools/internal/fixture.
package fixture

import "testing"

func Listed(t testing.TB, dir string) string { return dir }

// Outside names a file, not a folder go list reads.
func Outside(t testing.TB, path string) string { return path }
