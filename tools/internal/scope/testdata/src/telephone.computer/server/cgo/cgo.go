// Package cgo imports C, so the build compiles cmd/cgo's copy of this file and cgo's own files beside it.
package cgo // want "cgo's copy"

// #include <stdlib.h>
import "C"

// Size is in C's type.
func Size() C.size_t { return 0 }
