//go:build !darwin && !linux

package main

import "errors"

// loadAverage has no source on this system, so no measurement starts on it.
func loadAverage() (float64, error) {
	return 0, errors.New("this system gives no load average")
}
