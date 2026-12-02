package alert

import "golang.org/x/sys/unix"

// Use is the share in use that MeasureDisk returns for a file system whose statfs answer is st.
func Use(st *unix.Statfs_t) (int, error) { return use(st) }

// Check is a check of what Run read, logging each alert past its limit.
var Check = check
