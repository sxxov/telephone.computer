package start

import (
	"os"
	"testing"
)

// A test takes its settings from flags, never the environment.
func TestStart(t *testing.T) {
	if os.Getenv("CI") != "" { // want `os.Getenv reads the environment`
		t.Skip()
	}
}
