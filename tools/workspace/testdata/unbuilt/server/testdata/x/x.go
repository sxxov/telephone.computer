// Package x is linked into the server from under testdata/.
package x // want "linked"

// X is what the server calls.
func X() int { return 1 }
