package fixture

import "testing"

// Write is a tool's test helper: the audit counts product code only.
func Write(tb testing.TB) {
	tb.Helper()
}
