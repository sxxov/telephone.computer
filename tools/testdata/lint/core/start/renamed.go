package start

import sys "syscall"

// A call is matched by the package it comes from, so renaming that package gets it no further.
func Renamed() {
	_ = sys.Exec("true", nil, nil) // want "forbidigo: .*product code starts no process"
}
