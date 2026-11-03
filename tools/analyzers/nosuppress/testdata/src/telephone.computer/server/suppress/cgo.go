package suppress

// #include <stdlib.h>
import "C"

// Free sits in a file that imports C, which reaches the analyzer as cgo's copy under cgo's header: the copy is the
// hand-written file, suppressions and all.
func Free() C.size_t { return 0 } //nolint:unused // want `no lint suppressions`
