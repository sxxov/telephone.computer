// Package fixture stands in for tools/internal/fixture.
package fixture

import "testing"

func PrepareListed(t testing.TB, dir string) string { return dir }

// FindOutside names a file, not a folder go list reads.
func FindOutside(t testing.TB, path string) string { return path }
