package climbs

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

const up = ".." // want "climbs out of the tools module"

type file struct{ path string }

func TestBad(t *testing.T) {
	_, _ = os.ReadFile("../mise.toml")                 // want "climbs out of the tools module"
	_, _ = os.ReadFile(filepath.Join("..", "x"))       // want "climbs out of the tools module"
	_, _ = os.ReadFile("testdata/../../go.work")       // want "climbs out of the tools module"
	_, _ = os.ReadFile(filepath.Join(up, "x"))         // want "climbs out of the tools module"
	_, _ = os.ReadFile("../" + "android/build.gradle") // want "climbs out of the tools module"
	_ = filepath.Join("..", t.TempDir())               // want "climbs out of the tools module"
	_ = &exec.Cmd{Dir: ".."}                           // want "climbs out of the tools module"
	command := exec.Command("mise", "tasks")
	command.Dir = ".."     // want "climbs out of the tools module"
	t.Chdir("..")          // want "climbs out of the tools module"
	_, _ = os.ReadFile(up) // a named constant is reported where it is declared
}

func TestGood(t *testing.T) {
	_, _ = os.ReadFile("testdata/fixture.txt")
	_, _ = os.ReadFile(filepath.Join("testdata", "..", "go.mod"))
	_ = filepath.Join(t.TempDir(), "..", "..") // relative to what the variable holds
	_ = "https://example.com/../docs"          // a URL is not a file the test reads
	_ = "/abs/../olute"
	_ = "a..b/..c"
	// A test's cases and the results it wants are data, unless a call joins them.
	_ = []string{"../go.work", "../../elsewhere"}
	_ = map[string]string{"link": "../../target"}
	_ = []file{{"../go.work"}, {path: "../go.work"}}
}
