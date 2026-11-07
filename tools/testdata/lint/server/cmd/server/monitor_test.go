package main

import (
	"os/exec" // want "depguard: import 'os/exec' is not allowed from list 'processes'"
	"testing"
)

// The monitor's test is not its file, so it starts no process: the monitor starts the test's child.
func TestWatch(t *testing.T) { _ = exec.Command("true") }
