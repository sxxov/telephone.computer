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

// Standard writes through the standard descriptors' paths, which on Linux are symlinks into /proc/self/fd.
func Standard(text string) {
	_ = os.WriteFile("/dev/stderr", []byte(text), 0)                           // want `"/dev/stderr" leads into /proc`
	_, _ = os.OpenFile("/dev//stdout", os.O_WRONLY, 0)                         // want `"/dev//stdout" leads into /proc`
	_, _ = os.Create("dev/stderr")                                             // want `"dev/stderr" leads into /proc`
	_, _ = os.OpenFile("/dev/fd/../stderr", os.O_WRONLY, 0)                    // want `"/dev/fd/\.\./stderr" leads into /proc`
	_, _ = os.OpenFile(filepath.Join("/dev", "stdout"), os.O_WRONLY, 0)        // want `"/dev/stdout" leads into /proc`
	_, _ = os.Open("/dev/stdin")                                               // want `"/dev/stdin" leads into /proc`
	_, _ = os.OpenFile("/tmp/../dev/./stderr", os.O_WRONLY|os.O_APPEND, 0o600) // want `"/tmp/\.\./dev/\./stderr" leads into /proc`
}

// Fine names paths that only look alike, and joins what it cannot know.
func Fine(dir string) {
	_, _ = os.ReadFile("/process/notes")
	_, _ = os.ReadFile("data/proc/self")
	_, _ = os.ReadFile(filepath.Join("/", "processes"))
	_, _ = os.ReadFile(filepath.Join(dir, "proc"))
	_, _ = os.ReadFile("/dev/fdx")
	_, _ = os.Open("/dev/null")
	_, _ = os.Open("/dev/stderrs")
	_, _ = os.Open("/var/log/stderr")
	_ = "proc"
}
