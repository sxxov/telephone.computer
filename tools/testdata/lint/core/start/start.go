// Package start is product code: it starts no process, through os/exec or around it.
package start

import (
	"os"
	"os/exec" // want "depguard: import 'os/exec' is not allowed from list 'processes'"
	"syscall"
)

func Run() {
	_ = exec.Command("true")
	_, _ = os.StartProcess("true", nil, nil)  // want "forbidigo: .*product code starts no process"
	_ = syscall.Exec("true", nil, nil)        // want "forbidigo: .*product code starts no process"
	_, _ = syscall.ForkExec("true", nil, nil) // want "forbidigo: .*product code starts no process"
}
