// Package clock reaches into the runtime through //go:linkname, for a function and for a variable. The core may
// import unsafe, where no sensitive value lives, but not link past the rules.
package clock

import _ "unsafe"

//go:linkname nanotime runtime.nanotime // want `//go:linkname binds to another package's unexported code or state`
func nanotime() int64 // want `nanotime is declared without a body`

//go:linkname envs syscall.envs // want `//go:linkname binds to another package's unexported code or state`
var envs []string

// Now and Environment use what the directives bind.
func Now() int64 { return nanotime() }

func Environment() []string { return envs }

// A comment that names go:linkname in prose binds nothing.
func Prose() {}
