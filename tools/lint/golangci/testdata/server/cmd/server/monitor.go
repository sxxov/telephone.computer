// Command server's monitor is the one file of product code that may import os/exec: it starts the server's own
// binary. The exemption is depguard's alone, so it starts no process around os/exec either.
package main

import (
	"os"
	"os/exec"
)

func watch() {
	_ = exec.Command(os.Args[0], "serve").Run()
	_, _ = os.StartProcess(os.Args[0], nil, nil) // want "forbidigo: .*product code starts no process"
}
