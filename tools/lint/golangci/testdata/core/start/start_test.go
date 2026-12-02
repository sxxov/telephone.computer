package start

import (
	"os/exec" // want "depguard: import 'os/exec' is not allowed from list 'processes'"
	"testing"
)

// A product test starts no process either.
func TestRun(t *testing.T) { _ = exec.Command("true") }
