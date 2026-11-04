package harden_test

import (
	"io/fs"
	"path/filepath"
	"testing"

	"golang.org/x/sys/unix"

	"telephone.computer/server/harden"
	"telephone.computer/server/store"
)

// After Process, the files of a database the server creates are its own alone, where SQLite would make them readable
// to every user, and the process may write no core file. Process changes the whole process, so the test runs alone.
// Dropping root runs only as root on Linux: the restore drill shows it on the server's own machine.
func TestProcessKeepsNewFilesPrivateAndCoreFilesOff(t *testing.T) {
	dir := t.TempDir()
	if err := harden.Process(dir); err != nil {
		t.Fatal(err)
	}
	db, err := store.OpenControl(t.Context(), filepath.Join(dir, store.ControlName))
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	files := 0
	if err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		files++
		info, err := d.Info()
		if err == nil && info.Mode().Perm()&harden.Umask != 0 {
			t.Errorf("%s is %v: another user may read it", d.Name(), info.Mode().Perm())
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if files == 0 {
		t.Fatal("opening control.db created no file")
	}
	var core unix.Rlimit
	if err := unix.Getrlimit(unix.RLIMIT_CORE, &core); err != nil || core.Cur != 0 || core.Max != 0 {
		t.Errorf("the core file limit is %+v, %v; want 0, which nothing can raise", core, err)
	}
}
