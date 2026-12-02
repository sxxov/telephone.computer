// Package dump writes memory, raw content included, to disk: as a heap dump, or as the core a crash dumps. It imports
// runtime/debug renamed, which the ban sees through.
package dump

import rd "runtime/debug"

// Dump writes the heap to the file fd names, and makes the next crash dump core.
func Dump(fd uintptr) {
	rd.WriteHeapDump(fd)     // want "forbidigo: .*a heap dump or core dump writes memory"
	_ = rd.SetTraceback      // want "forbidigo: .*a heap dump or core dump writes memory"
	rd.SetTraceback("crash") // want "forbidigo: .*a heap dump or core dump writes memory"
}
