package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// judgeLoad returns why a measurement must not start at this load, in one line, or "" when the host is quiet enough.
func judgeLoad(load, limit float64) string {
	if load <= limit {
		return ""
	}
	return fmt.Sprintf("quiethost: the host's load is %.1f, over %.1f: a measurement now would time the host's other "+
		"work, not the app; run it once the load falls", load, limit)
}

// loadavgSize is Darwin's struct loadavg on a 64-bit host: fixpt_t ldavg[3], then long fscale on an 8-byte boundary.
const loadavgSize = 24

// parseSysctlLoad reads the one-minute load from Darwin's vm.loadavg, a struct loadavg in the host's byte order.
func parseSysctlLoad(b []byte) (float64, error) {
	if len(b) != loadavgSize {
		return 0, fmt.Errorf("vm.loadavg is %d bytes, not %d", len(b), loadavgSize)
	}
	scale := binary.NativeEndian.Uint64(b[16:])
	if scale == 0 {
		return 0, errors.New("vm.loadavg has no scale")
	}
	return float64(binary.NativeEndian.Uint32(b)) / float64(scale), nil
}

// parseProcLoadavg reads the one-minute load from Linux's /proc/loadavg, its first field.
func parseProcLoadavg(text string) (float64, error) {
	first, _, _ := strings.Cut(strings.TrimSpace(text), " ")
	return strconv.ParseFloat(first, 64)
}
