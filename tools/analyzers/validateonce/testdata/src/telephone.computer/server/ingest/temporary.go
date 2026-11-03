package ingest

import "os"

const none = ""

// Temporary makes temporary files and folders: in TMPDIR's folder, the environment's, when it names none.
func Temporary(dir string) {
	_, _ = os.MkdirTemp("", "x")    // want `os.MkdirTemp without a folder reads TMPDIR`
	_, _ = os.CreateTemp(none, "x") // want `os.CreateTemp without a folder reads TMPDIR`
	create := os.CreateTemp         // want `os.CreateTemp without a folder reads TMPDIR`
	_, _ = create(dir, "x")
	_, _ = os.MkdirTemp(dir, "x")   // a folder passed in reads nothing
	_, _ = os.CreateTemp(".", "x") // nor does a constant one
}
