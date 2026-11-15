package deep_test

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDeep(t *testing.T) {
	_, _ = os.ReadFile("../testdata/fixture.txt")
	_, _ = os.ReadFile(filepath.Join("..", "go.mod"))
	_ = os.DirFS("..")
	_, _ = os.ReadFile("../../mise.toml")              // want "climbs out of the tools module"
	_, _ = os.ReadFile(filepath.Join("..", "..", "x")) // want "climbs out of the tools module"
	_ = []string{filepath.Join("..", "..")}            // want "climbs out of the tools module"
}
