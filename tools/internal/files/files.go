// Package files writes the files the tools make, with the folders they go in.
package files

import (
	"os"
	"path/filepath"
)

// Write writes data to the file name, making its folder, and those above it, as needed. A file that exists is
// replaced. Folders are made 0o755 and the file 0o644.
func Write(name string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	return os.WriteFile(name, data, 0o644)
}

// Copy writes the file from's contents to the file to, as Write does.
func Copy(from, to string) error {
	data, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	return Write(to, data)
}
