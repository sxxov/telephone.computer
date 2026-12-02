package ingest

import "io"

// A test's errors are not reported: they leave nothing.
func helper() error { return io.EOF }
