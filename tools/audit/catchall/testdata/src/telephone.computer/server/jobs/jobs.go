// Package jobs is not in scope.Recovers, so its recover() is counted.
package jobs

import (
	"errors"
	"io"
	"os"
	"strconv"
)

func Run(closer io.Closer, f func()) (n int) {
	defer func() {
		if recover() != nil { // want `recover\(\) turns a crash into a value`
			n = -1
		}
	}()
	_ = closer.Close()                // want `drops an error`
	n, _ = strconv.Atoi("12")        // want `drops an error`
	_, _ = os.Stat("x")              // want `drops an error`
	var err error = errors.New("x")
	_ = err                          // want `drops an error`
	_, ok := any(n).(int)            // a bool is not an error
	_ = ok
	_ = n // nor is an int
	f()
	return n
}
