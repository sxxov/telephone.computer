// Package proc reads the environment and memory through /proc, naming no function a rule lists.
package proc

import (
	"os"
	"path"
	"path/filepath"
)

const mem = "/proc/self/mem" // want `"/proc/self/mem" leads into /proc`

// Read reaches /proc however the constant path is spelled.
func Read(pid string) {
	_, _ = os.ReadFile("/proc/self/environ")                          // want `"/proc/self/environ" leads into /proc`
	_, _ = os.ReadFile("/proc/" + "self/environ")                     // want `"/proc/self/environ" leads into /proc`
	_, _ = os.Open(mem)                                               // want `"/proc/self/mem" leads into /proc`
	_, _ = os.ReadFile("//proc/self/environ")                         // want `"//proc/self/environ" leads into /proc`
	_, _ = os.ReadFile("/./proc/self/environ")                        // want `"/\./proc/self/environ" leads into /proc`
	_, _ = os.ReadFile("/tmp/../proc/self/environ")                   // want `"/tmp/\.\./proc/self/environ" leads into /proc`
	_, _ = os.ReadFile(filepath.Join("/", "proc", "self", "environ")) // want `"/proc/self/environ" leads into /proc`
	_, _ = os.ReadFile(path.Join("/proc", "self", "maps"))            // want `"/proc/self/maps" leads into /proc`
	_, _ = os.ReadFile(filepath.Join("/", "proc", pid, "environ"))    // want `"/proc" leads into /proc`
	_, _ = os.ReadFile("proc/self/environ")                           // want `"proc/self/environ" leads into /proc`
	_, _ = os.ReadFile("../../proc/self/environ")                     // want `"\.\./\.\./proc/self/environ" leads into /proc`
}

// Through reaches /proc through /dev's symlinks into it, past which .. climbs inside /proc.
func Through() {
	_, _ = os.ReadFile("/dev/fd/../environ")                  // want `"/dev/fd/\.\./environ" leads into /proc`
	_ = os.DirFS("/dev/fd/..")                                // want `"/dev/fd/\.\." leads into /proc`
	_, _ = os.ReadFile(filepath.Join("/dev/fd", "..", "mem")) // want `"/dev/fd/\.\./mem" leads into /proc`
	_, _ = os.ReadFile("/dev/core")                           // want `"/dev/core" leads into /proc`
}

// Fine names paths that only look alike, and joins what it cannot know.
func Fine(dir string) {
	_, _ = os.ReadFile("/process/notes")
	_, _ = os.ReadFile("data/proc/self")
	_, _ = os.ReadFile(filepath.Join("/", "processes"))
	_, _ = os.ReadFile(filepath.Join(dir, "proc"))
	_, _ = os.ReadFile("/dev/fdx")
	_, _ = os.Open("/dev/null")
	_ = "proc"
}
