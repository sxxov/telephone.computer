package sqlitetest

import "testing"

// Open is the harness's: it may import testing and mark itself a helper.
func Open(tb testing.TB) string {
	tb.Helper()
	return "db"
}
