// Package proc reads the environment and memory through /proc, naming no function a rule lists.
package proc

import (
	"os"
	"path"
	"path/filepath"
)

const mem = "/proc/self/mem" // want `"/proc/self/mem" is under /proc`

// Read reaches /proc however the path is spelled.
func Read(pid string) {
	_, _ = os.ReadFile("/proc/self/environ")                          // want `"/proc/self/environ" is under /proc`
	_, _ = os.ReadFile("/proc/" + "self/environ")                     // want `"/proc/self/environ" is under /proc`
	_, _ = os.Open(mem)                                               // want `"/proc/self/mem" is under /proc`
	_, _ = os.ReadFile("//proc/self/environ")                         // want `"//proc/self/environ" is under /proc`
	_, _ = os.ReadFile("/./proc/self/environ")                        // want `"/\./proc/self/environ" is under /proc`
	_, _ = os.ReadFile("/tmp/../proc/self/environ")                   // want `"/tmp/\.\./proc/self/environ" is under /proc`
	_, _ = os.ReadFile(filepath.Join("/", "proc", "self", "environ")) // want `"/proc/self/environ" is under /proc`
	_, _ = os.ReadFile(path.Join("/proc", "self", "maps"))            // want `"/proc/self/maps" is under /proc`
	_, _ = os.ReadFile(filepath.Join("/", "proc", pid, "environ"))    // want `"/proc" is under /proc`
	_, _ = os.ReadFile("proc/self/environ")                           // want `"proc/self/environ" is under /proc`
	_, _ = os.ReadFile("../../proc/self/environ")                     // want `"\.\./\.\./proc/self/environ" is under /proc`
}

// Fine names paths that only look alike, and joins what it cannot know.
func Fine(dir string) {
	_, _ = os.ReadFile("/process/notes")
	_, _ = os.ReadFile("data/proc/self")
	_, _ = os.ReadFile(filepath.Join("/", "processes"))
	_, _ = os.ReadFile(filepath.Join(dir, "proc"))
	_ = "proc"
}
