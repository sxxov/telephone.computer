package store

import "testing" // want `a file that is no test imports testing outside the harness`

// Open is a helper in a product file, where it ships.
func Open(tb testing.TB) string { return "db" }
