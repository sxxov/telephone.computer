package mobile

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"maunium.net/go/mautrix/mediaproxy"
)

// Data at rest (C102, plan064 M6). The native module gives the connector
// directory and its database a protection class (iOS) or puts them in
// no-backup storage (Android), and the database mode 0600; these tests check
// what the Go runtime adds on the host: SQLite's -wal and -shm files and the
// attachment cache stay private and keep the directory's protection class.

const (
	// FileProtectionType.completeUntilFirstUserAuthentication, the class
	// ConnectorRuntimeModule.swift sets.
	classUntilFirstUnlock = 3
	// completeUnlessOpen, which is not the host's default class: a file that
	// shows it took it from its directory.
	classUnlessOpen = 2
)

// protectedConnector lays out what the native module prepares before Open:
// a 0700 connector directory and a 0600 database, both of class.
func protectedConnector(t *testing.T, class int) (string, string) {
	t.Helper()
	directory := filepath.Join(t.TempDir(), "connector")
	if err := os.Mkdir(directory, 0o700); err != nil {
		t.Fatal(err)
	}
	setProtectionClass(t, directory, class)
	path := filepath.Join(directory, "instagram.sqlite3")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	setProtectionClass(t, path, class)
	return directory, path
}

// checkProtected fails unless path has exactly mode (type and permissions)
// and, where the host keeps classes, class.
func checkProtected(t *testing.T, path string, mode fs.FileMode, class int) {
	t.Helper()
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode() != mode {
		t.Errorf("%s has mode %v, want %v", filepath.Base(path), info.Mode(), mode)
	}
	if got, ok := protectionClass(t, path); ok && got != class {
		t.Errorf("%s has protection class %d, want %d", filepath.Base(path), got, class)
	}
}

func TestTheConnectorDatabaseItsSidecarsAndAttachmentsStayProtected(t *testing.T) {
	// A permissive umask, so only the runtime and SQLite decide the modes.
	previous := syscall.Umask(0)
	defer syscall.Umask(previous)
	for name, class := range map[string]int{"until first unlock": classUntilFirstUnlock, "inherited": classUnlessOpen} {
		t.Run(name, func(t *testing.T) {
			directory, path := protectedConnector(t, class)
			cache := filepath.Join(directory, "attachments", "instagram")
			leftover := filepath.Join(cache, "attachment-left-by-a-crash")
			if err := os.MkdirAll(cache, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(leftover, []byte("media"), 0o644); err != nil {
				t.Fatal(err)
			}
			runtime, err := Open("instagram", path)
			if err != nil {
				t.Fatal(err)
			}
			defer runtime.Close()
			var secureDelete int
			var journal string
			if err := runtime.db.QueryRow(`PRAGMA secure_delete`).Scan(&secureDelete); err != nil || secureDelete != 1 {
				t.Errorf("secure_delete = %d, %v", secureDelete, err)
			}
			if err := runtime.db.QueryRow(`PRAGMA journal_mode`).Scan(&journal); err != nil || journal != "wal" {
				t.Errorf("journal_mode = %q, %v", journal, err)
			}
			if _, err := os.Stat(leftover); !os.IsNotExist(err) {
				t.Errorf("a leftover attachment survived Open: %v", err)
			}
			var written string
			data, _, err := readMediaResponse(context.Background(), &mediaproxy.GetMediaResponseFile{
				Callback: func(file *os.File) (*mediaproxy.FileMeta, error) {
					written = file.Name()
					checkProtected(t, written, 0o600, class)
					_, err := file.WriteString("attachment bytes")
					return &mediaproxy.FileMeta{ContentType: "image/png"}, err
				},
			}, runtime.attachments, 1<<20)
			if err != nil || string(data) != "attachment bytes" {
				t.Fatalf("attachment read %q, %v", data, err)
			}
			if filepath.Dir(written) != cache {
				t.Errorf("the attachment was written in %s, not the cache %s", filepath.Dir(written), cache)
			}
			if _, err := os.Stat(written); !os.IsNotExist(err) {
				t.Errorf("the attachment file was kept: %v", err)
			}
			// Open wrote its migrations, so SQLite has made both sidecar files.
			for _, file := range []string{path, path + "-wal", path + "-shm"} {
				checkProtected(t, file, 0o600, class)
			}
			for _, folder := range []string{filepath.Dir(cache), cache} {
				checkProtected(t, folder, fs.ModeDir|0o700, class)
			}
		})
	}
}

func TestOpenRefusesADatabaseOthersCouldReach(t *testing.T) {
	directory := t.TempDir()
	private := filepath.Join(directory, "private.sqlite3")
	if err := os.WriteFile(private, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(directory, "link.sqlite3")
	if err := os.Symlink(private, link); err != nil {
		t.Fatal(err)
	}
	refused := []string{"connector/relative.sqlite3", link, directory}
	for index, perm := range []fs.FileMode{0o640, 0o604, 0o620, 0o602} {
		path := filepath.Join(directory, "shared-"+string(rune('a'+index))+".sqlite3")
		if err := os.WriteFile(path, nil, perm); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, perm); err != nil {
			t.Fatal(err)
		}
		refused = append(refused, path)
	}
	for _, path := range refused {
		if runtime, err := Open("instagram", path); err == nil {
			_ = runtime.Close()
			t.Errorf("Open accepted %s", path)
		}
	}
	if _, err := os.Stat(filepath.Join(directory, "attachments")); !os.IsNotExist(err) {
		t.Errorf("a refused Open made an attachment cache: %v", err)
	}
}
