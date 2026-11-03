// Package probe is a tool's, outside product code.
package probe

import "os"

func Read() { _, _ = os.ReadFile("/proc/self/status") }
