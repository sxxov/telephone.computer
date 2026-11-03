// Package run is a tool: it starts commands, through tools/internal/command alone.
package run

import (
	"os"
	"os/exec" // want "depguard: import 'os/exec' is not allowed from list 'commands'"
)

func Run() {
	_ = exec.Command("true")
	_, _ = os.StartProcess("true", nil, nil) // want "forbidigo: .*tools start commands through tools/internal/command"
}
