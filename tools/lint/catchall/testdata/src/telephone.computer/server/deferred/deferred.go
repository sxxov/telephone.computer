// Package deferred is in scope.Recovers: its recover() is admitted, and a dropped error is still counted.
package deferred

import "io"

func Call(closer io.Closer, handler func() error) (err error) {
	defer func() {
		if recover() != nil { // a job's entry: admitted
			err = io.ErrUnexpectedEOF
		}
	}()
	_ = closer.Close() // want `drops an error`
	return handler()
}
