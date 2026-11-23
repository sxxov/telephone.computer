package readsdocs

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBad(t *testing.T) {
	_, _ = os.ReadFile("../../docs/plan.md")             // want `tests never read docs/`
	_, _ = os.ReadFile(filepath.Join("..", "docs", "x")) // want `tests never read docs/`
	_ = os.DirFS(`docs\architecture`)                    // want `tests never read docs/`
}

func TestGood(t *testing.T) {
	_, _ = os.ReadFile("testdata/docsish.txt")
	_ = "https://example.com/docs/page" // a URL is not a file the test reads
	_ = "mydocs/notes"
}
