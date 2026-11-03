package replay

import (
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
)

// The seed cases are recordings from the test number, reviewed and committed
// under a testdata directory, one folder per case:
// <root>/whatsapp/<case>/recording.jsonl, with its stamp beside it.

// CasePath is where the named WhatsApp case sits under root.
func CasePath(root, name string) string {
	return filepath.Join(root, "whatsapp", name, "recording.jsonl")
}

// Cases lists every recording under root, by path in lexical order: every
// .jsonl file, wherever it sits, so a recording outside the layout is listed
// too.
func Cases(root string) ([]string, error) {
	var paths []string
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err == nil && !entry.IsDir() && filepath.Ext(path) == ".jsonl" {
			paths = append(paths, path)
		}
		return err
	})
	return paths, err
}

// ReadCase reads the recording at path: its bytes and its typed lines.
func ReadCase(path string) ([]byte, []Entry, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, err
	}
	entries, err := ReadRecording(bytes.NewReader(raw))
	return raw, entries, err
}
