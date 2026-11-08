package fixture

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/command"
)

// Read returns the files under root, slash-separated paths relative to root mapped to their contents, as Write takes
// them. It fails the test on any error.
func Read(t testing.TB, root string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, path)
		files[filepath.ToSlash(rel)] = string(data)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

// Ran is a command that Runner's runner took instead of running it.
type Ran struct {
	// Dir is the folder it was to run in; "" is the working directory.
	Dir string
	// Args are its name, then its arguments.
	Args []string
	// Files are the files Dir held then, as Read returns them, or nil when Dir is "": the working directory is the
	// test's package, not a folder the test made.
	Files map[string]string
}

// Runner returns a command.Runner that runs nothing: it appends each command it is given to *ran, and succeeds. The
// code under test calls it on the test's goroutine, since it fails the test when it cannot read the command's folder.
func Runner(t testing.TB, ran *[]Ran) command.Runner {
	return func(_ context.Context, spec command.Spec, name string, args ...string) error {
		c := Ran{Dir: spec.Dir, Args: append([]string{name}, args...)}
		if spec.Dir != "" {
			c.Files = Read(t, spec.Dir)
		}
		*ran = append(*ran, c)
		return nil
	}
}
