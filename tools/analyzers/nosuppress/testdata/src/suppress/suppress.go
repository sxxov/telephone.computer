package suppress

import "os"

func Bad() {
	os.Remove("x") //nolint:errcheck // want `no lint suppressions`
	os.Remove("y") // nolint // want `no lint suppressions`
}

//lint:ignore SA4006 reason // want `no lint suppressions`
func BadToo() {}

// Good mentions nolint in prose, which suppresses nothing.
func Good() {}
