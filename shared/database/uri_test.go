package database_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/templates"
)

// A relative path names the file under the working directory, as a shell's path does, not at a host its first folder
// names, which SQLite refuses; an absolute path names its file, and the query reaches SQLite.
func TestASQLiteURINamesARelativePathUnderTheWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	if err := os.Mkdir("data", 0o700); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{filepath.Join("data", "relative.sqlite"), filepath.Join(dir, "data", "absolute.sqlite")} {
		db, err := templates.OpenMattn(t.Context(), database.FormatSQLiteURI(path, "mode=rwc"))
		if err == nil {
			_, err = db.Exec("CREATE TABLE t (a)")
			err = errors.Join(err, db.Close())
		}
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
	}
	for _, name := range []string{"relative.sqlite", "absolute.sqlite"} {
		if _, err := os.Stat(filepath.Join(dir, "data", name)); err != nil {
			t.Errorf("no %s under the working directory: %v", name, err)
		}
	}
	db, err := templates.OpenMattn(t.Context(), database.FormatSQLiteURI(filepath.Join("data", "absent.sqlite"), "mode=ro"))
	if err == nil {
		err = errors.Join(db.Ping(), db.Close())
	}
	if err == nil {
		t.Error("mode=ro opened a file that is not there: the query did not reach SQLite")
	}
}
