// Package recordings reads the networks' seed cases, the recordings the replay's tests take as input, and stages a
// recording where a reviewer approves it. A seed case is a recording from a test account, scrubbed, reviewed and
// committed with its stamp at core/networks/<network>/testdata/<case>/recording.jsonl (RFC 9.1), as layout names it.
// It imports nothing else of core/replay, so that package's own tests read the cases through it. It only finds and
// reads a case: replay.ReadRecording is its one decoder.
package recordings

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/core/replay/layout"
)

// JoinTestdata is a network's testdata folder under root, the core module's networks folder: its seed cases, and
// what its tests make from them.
func JoinTestdata(root, network string) string {
	return filepath.Join(root, network, layout.Testdata)
}

// JoinPath is where a network's named seed case sits, under root, the core module's networks folder.
func JoinPath(root, network, name string) string {
	return filepath.Join(JoinTestdata(root, network), name, layout.CaseFile)
}

// FindRoot is the core module's networks folder, found from the test's working directory, which go test sets to its
// package's folder: the nearest folder above it that holds a go.mod, the core module's for any test of the core.
func FindRoot(t testing.TB) string {
	t.Helper()
	dir, err := os.Getwd()
	if err == nil {
		dir, err = findNetworks(dir)
	}
	if err != nil {
		t.Fatalf("recordings: %v", err)
	}
	return dir
}

// findNetworks is the networks folder of the module dir is in: beside the go.mod of dir or the nearest folder above it.
func findNetworks(dir string) (string, error) {
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return filepath.Join(dir, layout.Networks), nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", errors.New("no go.mod above the test's folder")
		}
		dir = parent
	}
}

func ReadCase(t testing.TB, network, name string) []byte {
	t.Helper()
	recording, err := os.ReadFile(JoinPath(FindRoot(t), network, name))
	if err != nil {
		t.Fatal(err)
	}
	return recording
}

// ListCases lists every committed recording, by path in lexical order: every recording (layout.Extension) under every
// network's testdata, wherever it sits there, so a recording outside the layout is listed too. A tree without one fails
// t.
func ListCases(t testing.TB) []string {
	t.Helper()
	paths, err := listRecordings(FindRoot(t))
	if err != nil {
		t.Fatalf("recordings: %v", err)
	}
	return paths
}

// ListTestdata lists every network's testdata folder, which holds its seed cases and what its tests make from them, in
// lexical order.
func ListTestdata(t testing.TB) []string {
	t.Helper()
	folders, err := findTestdata(FindRoot(t))
	if err != nil {
		t.Fatalf("recordings: %v", err)
	}
	return folders
}

// findTestdata are the testdata folders of every network under root, in lexical order.
func findTestdata(root string) ([]string, error) {
	return filepath.Glob(JoinTestdata(root, "*"))
}

// listRecordings are the recordings under every network's testdata under root, in lexical order, or an error when there
// is none.
func listRecordings(root string) ([]string, error) {
	folders, err := findTestdata(root)
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, folder := range folders {
		err := filepath.WalkDir(folder, func(path string, entry fs.DirEntry, err error) error {
			if err == nil && !entry.IsDir() && filepath.Ext(path) == layout.Extension {
				paths = append(paths, path)
			}
			return err
		})
		if err != nil {
			return nil, err
		}
	}
	if len(paths) == 0 {
		return nil, fmt.Errorf("no recording under %s", root)
	}
	return paths, nil
}

// CheckEach runs check on every committed recording (ListCases) with its path and its bytes, each in a parallel subtest
// named by its path under the networks folder, all under one subtest, "cases". It returns once every case has run, so a
// check across the cases can follow it; one that counts across them counts per case and adds up under a lock.
func CheckEach(t *testing.T, check func(t *testing.T, path string, recording []byte)) {
	t.Helper()
	root := FindRoot(t)
	paths := ListCases(t)
	t.Run("cases", func(t *testing.T) {
		for _, path := range paths {
			name, err := filepath.Rel(root, path)
			if err != nil {
				t.Fatal(err)
			}
			t.Run(filepath.ToSlash(name), func(t *testing.T) {
				t.Parallel()
				recording, err := os.ReadFile(path)
				if err != nil {
					t.Fatal(err)
				}
				check(t, path, recording)
			})
		}
	})
}

// Stage writes recording into a folder of its own, where a reviewer approves it, with the recorder's report beside it
// (layout.ReportPath), as the recorder writes it, unless report is nil. It returns the recording's path.
func Stage(t testing.TB, recording []byte, report map[string]int) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), layout.CaseFile)
	err := os.WriteFile(path, recording, 0o600)
	if report != nil {
		encoded, encodeErr := json.MarshalIndent(report, "", "  ")
		err = errors.Join(err, encodeErr, os.WriteFile(layout.ReportPath(path), append(encoded, '\n'), 0o600))
	}
	if err != nil {
		t.Fatalf("recordings: %v", err)
	}
	return path
}
