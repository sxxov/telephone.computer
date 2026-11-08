package ingest

import (
	"os"
	"testing"
)

// A test's files are its temporary folder's, so the content path's tests may import what its code may not.
func TestWindow(t *testing.T) { _ = os.TempDir() }
