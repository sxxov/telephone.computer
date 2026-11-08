package main

import "golang.org/x/sys/unix"

// loadAverage is the host's one-minute load average, from the kernel's vm.loadavg.
func loadAverage() (float64, error) {
	b, err := unix.SysctlRaw("vm.loadavg")
	if err != nil {
		return 0, err
	}
	return parseSysctlLoadavg(b)
}
