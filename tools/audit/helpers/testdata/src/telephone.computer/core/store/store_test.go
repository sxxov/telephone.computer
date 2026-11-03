package store

import "testing"

func open(t *testing.T) string { // want `open is a test helper outside the harness`
	t.Helper()
	return "db"
}

func must(tb testing.TB, err error) { // want `must is a test helper outside the harness`
	tb.Helper()
	if err != nil {
		tb.Fatal(err)
	}
}

// plain is not a helper: it never marks itself one.
func plain() string { return "row" }

func TestStore(t *testing.T) {
	must(t, nil)
	_ = open(t) + plain()
}
