package replay

import "testing"

// A test is not the recorder: its panics are its own.
func TestPanics(t *testing.T) {
	defer func() { _ = recover() }()
	panic(t.Name())
}
