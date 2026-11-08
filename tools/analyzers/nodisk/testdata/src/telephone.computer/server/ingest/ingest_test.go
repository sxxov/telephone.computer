package ingest

import (
	"net/http"
	"testing"
)

// A test may parse a multipart form, whose parts past the memory bound go to temporary files: a test's files are its
// temporary folder's.
func TestParses(t *testing.T) {
	_ = (&http.Request{}).ParseMultipartForm(1 << 20)
}
