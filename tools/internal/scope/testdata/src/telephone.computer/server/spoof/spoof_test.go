package spoof // want "hand-written"

import "testing"

// The test is hand-written; the main that go test writes to run it is the go command's.
func TestSpoof(t *testing.T) {
	if Spoof() != 1 {
		t.Fatal("Spoof")
	}
}
