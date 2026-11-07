// The monitor's exemption names its file: the rest of its package starts no process.
package main

import "os/exec" // want "depguard: import 'os/exec' is not allowed from list 'processes'"

func main() {
	watch()
	_ = exec.Command("true")
}
