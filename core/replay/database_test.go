package replay

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/templates"
)

// A database's review shows every row of every table, each text quoted, so no value can start a line of the review of
// its own, read as SQLite holds it, never as the driver converts a column's type; a blob shows the text inside it. An
// integer that reads as a real time is listed by its column, for the reviewer to judge. Reading writes nothing, even
// of a database in write-ahead mode, as the core's are: the bytes are as they were, with nothing beside them.
func TestADatabasesReviewShowsEveryRowAsItIsHeld(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "data", "core.sqlite")
	templates.WriteDatabase(t, path, "PRAGMA journal_mode = WAL",
		"CREATE TABLE chat (title TEXT, sent DATETIME, body BLOB, at INTEGER)",
		`INSERT INTO chat VALUES ('lorem'||char(10)||'== forged', '2100-01-01 00:00:00', x'0a056c6f72656d1205697073756d', 1793698210)`,
		"CREATE TABLE empty (id INTEGER PRIMARY KEY)")
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	review, err := ReviewDatabase(path)
	if err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	shown := review.String()
	want := `title="lorem\n== forged" sent="2100-01-01 00:00:00" body=blob(14 bytes) "lorem" "ipsum" at=1793698210`
	if !strings.Contains(shown, "\n  "+want+"\n") || !strings.Contains(shown, `table "empty", 0 rows`) ||
		review.Times["chat.at"] != 1 || len(review.Anomalies) != 0 || len(review.Residue) != 0 {
		t.Errorf("the review shows\n%s\nwant the row %s, the empty table and one real time", shown, want)
	}
	if review.Digest != HashForReview(before) || !bytes.Equal(before, after) {
		t.Error("the review's digest is not of the bytes it read, or reading changed them")
	}
	for _, suffix := range sideFileSuffixes {
		if _, err := os.Stat(path + suffix); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("reading left %s beside the database: %v", suffix, err)
		}
	}
}

// What a deleted row leaves in the file's bytes, which no row shows, is listed for the reviewer by its offset; a
// database written with secure delete leaves nothing to list.
func TestTheReviewListsTheTextADeletedRowLeft(t *testing.T) {
	t.Parallel()
	for name, deletion := range map[string]string{"left": "OFF", "zeroed": "ON"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "core.sqlite")
			templates.WriteDatabase(t, path, "PRAGMA secure_delete = "+deletion, "CREATE TABLE chat (title TEXT)",
				"INSERT INTO chat VALUES ('kept lorem'), ('deleted ipsum')", "DELETE FROM chat WHERE title = 'deleted ipsum'")
			review, err := ReviewDatabase(path)
			if err != nil {
				t.Fatal(err)
			}
			listed := strings.Contains(strings.Join(review.Residue, "\n"), "deleted ipsum")
			if listed != (name == "left") || slices.ContainsFunc(review.Residue, func(r string) bool { return strings.Contains(r, "kept") }) {
				t.Errorf("residue %q; want the deleted text listed only when it was left, and no kept text", review.Residue)
			}
		})
	}
}

// A database named by a path relative to the working directory, as a person types one, is reviewed as one named
// absolutely: its first folder is a folder, not a host.
func TestADatabaseIsReviewedByARelativePath(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	path := filepath.Join("data", "core.sqlite")
	templates.WriteDatabase(t, filepath.Join(dir, path), "CREATE TABLE chat (title TEXT)", "INSERT INTO chat VALUES ('lorem')")
	review, err := ReviewDatabase(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(review.String(), "\n  title=\"lorem\"\n") {
		t.Errorf("the review by a relative path shows\n%s", review)
	}
}

// What would make the rows the review shows differ from the bytes stamped is an anomaly, which approval refuses: a
// journal beside the database, a damaged file, text not in UTF-8 (whose bytes no row's text can be found in). A
// database with none of them has none.
func TestTheReviewListsWhatMakesItsRowsDifferFromItsBytes(t *testing.T) {
	t.Parallel()
	for name, write := range map[string]func(t *testing.T, path string) error{
		"a journal beside it": func(t *testing.T, path string) error {
			templates.WriteDatabase(t, path, "CREATE TABLE chat (title TEXT)")
			return os.WriteFile(path+"-wal", []byte("pages"), 0o600)
		},
		"a damaged index": func(t *testing.T, path string) error {
			templates.WriteDatabase(t, path, "CREATE TABLE chat (title TEXT)", "CREATE INDEX chat_title ON chat (title)",
				"INSERT INTO chat VALUES ('lorem')")
			file, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			file[bytes.LastIndex(file, []byte("lorem"))+4] = 'x' // the index's copy, on the page made after the table's
			return os.WriteFile(path, file, 0o600)
		},
		"text in UTF-16": func(t *testing.T, path string) error {
			templates.WriteDatabase(t, path, "PRAGMA encoding = 'UTF-16le'", "CREATE TABLE chat (title TEXT)")
			return nil
		},
		"none": func(t *testing.T, path string) error {
			templates.WriteDatabase(t, path, "CREATE TABLE chat (title TEXT)", "INSERT INTO chat VALUES ('lorem')")
			return nil
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "core.sqlite")
			if err := write(t, path); err != nil {
				t.Fatal(err)
			}
			review, err := ReviewDatabase(path)
			if err != nil {
				t.Fatal(err)
			}
			if (len(review.Anomalies) == 0) != (name == "none") {
				t.Errorf("anomalies %q", review.Anomalies)
			}
		})
	}
}
