package alert

import "golang.org/x/sys/unix"

func MeasureBlocks(st *unix.Statfs_t) (int, error) { return measureBlocks(st) }

var LogAlerts = logAlerts
