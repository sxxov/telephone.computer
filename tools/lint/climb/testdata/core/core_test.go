// Package core stands for a module other than the tools, whose tests the rule leaves alone.
package core

import (
	"os"
	"testing"
)

func TestOutsideTheTools(t *testing.T) {
	_, _ = os.ReadFile("../schema/api.proto")
}
