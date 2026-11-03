package jobs

import (
	"os"
	"testing"
)

// Tests are not counted: a test that ignores an error fails on what it asserts next.
func TestRun(t *testing.T) {
	_ = os.Remove("x")
}
