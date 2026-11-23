package templates

import (
	"database/sql"
	"errors"
	"strings"
	"testing"

	"telephone.computer/shared/tokenizer"
)

// OpenProbe opens a one-column FTS5 table with the tokenizer.Tokenizer, with fts5vocab over it listing each token the
// tokenizer produced, and a documents table holding the original texts.
func OpenProbe(t *testing.T) *sql.DB {
	t.Helper()
	db := Empty.Open(t)
	_, err := db.Exec(`CREATE VIRTUAL TABLE probe USING fts5(body, tokenize='` + tokenizer.Tokenizer + `');
		CREATE VIRTUAL TABLE probe_tokens USING fts5vocab(probe, 'instance');
		CREATE TABLE documents (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`)
	if err != nil {
		t.Fatalf("create the FTS5 probe (SQLite needs FTS5: build with -tags sqlite_fts5, as mise does): %v", err)
	}
	return db
}

// ReadProbeColumn runs a query and returns its one text column, in order.
func ReadProbeColumn(t *testing.T, db *sql.DB, query string, args ...any) []string {
	t.Helper()
	rows, err := db.Query(query, args...)
	if err != nil {
		t.Fatal(err)
	}
	values := []string{}
	for rows.Next() {
		var value string
		if err := rows.Scan(&value); err != nil {
			t.Fatal(errors.Join(err, rows.Close()))
		}
		values = append(values, value)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		t.Fatal(err)
	}
	return values
}

// SearchProbe runs a plan as a store does: the index match, then instr() on the matched rows' text only.
func SearchProbe(t *testing.T, db *sql.DB, query string) []string {
	t.Helper()
	plan := tokenizer.ParseQuery(query)
	if plan.Match == "" {
		return []string{}
	}
	sqlText := `SELECT d.text FROM probe JOIN documents AS d ON d.id = probe.rowid WHERE probe MATCH ?` +
		strings.Repeat(` AND instr(d.text, ?) > 0`, len(plan.Confirm)) + ` ORDER BY d.id`
	args := []any{plan.Match}
	for _, confirm := range plan.Confirm {
		args = append(args, confirm)
	}
	return ReadProbeColumn(t, db, sqlText, args...)
}
