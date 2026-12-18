package replay

import (
	"bytes"
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	// The driver the core writes its databases with, so a database is read as it was written.
	_ "github.com/mattn/go-sqlite3"

	"telephone.computer/shared/database"
)

// DatabaseReview is what a person reads before a SQLite database made from reviewed recordings, such as an upgrade
// fixture's, is committed: every entry of its schema, every row of every table as text, and what a scrub could not
// account for. Nothing decodes a database's rows to check them against a scrub, so they are listed whole, as a
// golden is; what the reviewer judges is listed apart: integers that read as a real time, and the readable bytes no
// row holds, which a deleted row or a free page leaves. What would make the rows read differ from the bytes stamped is
// an anomaly, and ApproveReviewOutput refuses the database: a journal beside it, a damaged file, text not in UTF-8.
type DatabaseReview struct {
	Digest                     string // the database's digest (HashForReview), which its stamp holds
	PageSize, Pages, FreePages int
	Schema                     []string
	Tables                     []DatabaseTable
	Times                      map[string]int // "table.column", integers that read as a real time
	Residue                    []string       // "offset N: text", readable bytes no row holds
	Anomalies                  []string
}

// DatabaseTable is one table's rows as the review shows them: each row's values in its columns' order, text quoted.
type DatabaseTable struct {
	Name string
	Rows []string
}

// databaseHeader begins every SQLite database (the file format's first 16 bytes).
const databaseHeader = "SQLite format 3\x00"

// isDatabase reports whether file is a SQLite database, by its header, whatever its name.
func isDatabase(file []byte) bool {
	return bytes.HasPrefix(file, []byte(databaseHeader))
}

// sideFileSuffixes name, after a database's path, the files SQLite keeps beside it while it writes: a journal holds
// pages the database's own bytes do not, so a database with one beside it reads as other than its bytes.
var sideFileSuffixes = []string{"-wal", "-journal", "-shm"}

// minResidue is the fewest characters a run of readable bytes no row holds must have to be listed. A record's header
// and a page's pointers read as a character or a few by chance; a word is longer.
const minResidue = 4

// ReviewDatabase reviews the SQLite database at path. It reads the file's bytes once, digests them, and shows the rows
// the driver reads from the same file, opened immutable so reading writes nothing beside it; a file changed while it
// was read is an error.
func ReviewDatabase(path string) (DatabaseReview, error) {
	file, err := os.ReadFile(path)
	if err != nil {
		return DatabaseReview{}, err
	}
	if !isDatabase(file) {
		return DatabaseReview{}, fmt.Errorf("replay: %s is not a SQLite database", path)
	}
	review := DatabaseReview{Digest: HashForReview(file), Times: map[string]int{}}
	for _, suffix := range sideFileSuffixes {
		if _, err := os.Stat(path + suffix); err == nil {
			review.Anomalies = append(review.Anomalies, fmt.Sprintf(
				"%s beside it holds pages its bytes do not: close what wrote it, and review it again", path+suffix))
		} else if !errors.Is(err, fs.ErrNotExist) {
			return review, err
		}
	}
	db, err := sql.Open("sqlite3", database.FormatSQLiteURI(path, "mode=ro&immutable=1"))
	if err != nil {
		return review, err
	}
	held, err := review.readDatabase(db)
	if err = errors.Join(err, db.Close()); err != nil {
		return review, fmt.Errorf("replay: %s: %w", path, err)
	}
	if again, err := os.ReadFile(path); err != nil || !bytes.Equal(again, file) {
		return review, errors.Join(fmt.Errorf("replay: %s changed while it was reviewed", path), err)
	}
	review.Residue = findResidue(file, held)
	return review, nil
}

// readDatabase reads db's pages, schema and rows into the review, and returns every text and blob it holds: what
// findResidue accounts for.
func (r *DatabaseReview) readDatabase(db *sql.DB) ([][]byte, error) {
	var encoding string
	err := errors.Join(db.QueryRow("PRAGMA page_size").Scan(&r.PageSize), db.QueryRow("PRAGMA page_count").Scan(&r.Pages),
		db.QueryRow("PRAGMA freelist_count").Scan(&r.FreePages), db.QueryRow("PRAGMA encoding").Scan(&encoding))
	if err != nil {
		return nil, err
	}
	if encoding != "UTF-8" {
		r.Anomalies = append(r.Anomalies, fmt.Sprintf("its text is %s, not UTF-8: the bytes no row holds cannot be read", encoding))
	}
	integrity, err := queryTexts(db, "PRAGMA integrity_check")
	if err != nil {
		return nil, err
	}
	if !slices.Equal(integrity, []string{"ok"}) {
		for _, problem := range integrity {
			r.Anomalies = append(r.Anomalies, "damaged, so its rows may not be all it holds: "+strconv.Quote(problem))
		}
	}
	held := [][]byte{[]byte(databaseHeader)}
	tables, err := r.readSchema(db, &held)
	if err != nil {
		return nil, err
	}
	for _, table := range tables {
		rows, err := r.readRows(db, table, &held)
		if err != nil {
			return nil, fmt.Errorf("table %s: %w", table, err)
		}
		r.Tables = append(r.Tables, DatabaseTable{Name: table, Rows: rows})
	}
	return held, nil
}

// readSchema adds every entry of db's schema to the review, its SQL whole (a trigger's body is content too), and
// returns the tables whose rows it reads: every table but a virtual one, whose rows its module keeps in tables of their
// own, read in turn.
func (r *DatabaseReview) readSchema(db *sql.DB, held *[][]byte) (tables []string, err error) {
	rows, err := db.Query("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name")
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var kind, name, table string
		var statement sql.NullString
		if err := rows.Scan(&kind, &name, &table, &statement); err != nil {
			return nil, err
		}
		*held = append(*held, []byte(kind), []byte(name), []byte(table), []byte(statement.String))
		r.Schema = append(r.Schema, fmt.Sprintf("%s %s: %s", kind, strconv.Quote(name), formatSchemaSQL(statement)))
		if kind == "table" && !strings.HasPrefix(strings.ToUpper(statement.String), "CREATE VIRTUAL TABLE") {
			tables = append(tables, name)
		}
	}
	return tables, rows.Err()
}

func formatSchemaSQL(statement sql.NullString) string {
	if !statement.Valid {
		return "(made by SQLite)"
	}
	return strconv.Quote(statement.String)
}

// readRows returns table's rows as the review shows them, and adds each text, blob and integer to the review's
// accounts. Each column is read as +column, an expression with no declared type, so the driver hands over SQLite's
// own value, never one it converts for a column's type (a time for DATETIME, a bool for BOOLEAN).
func (r *DatabaseReview) readRows(db *sql.DB, table string, held *[][]byte) (shown []string, err error) {
	columns, err := listColumns(db, table)
	if err != nil {
		return nil, err
	}
	selected := make([]string, len(columns))
	for i, column := range columns {
		selected[i] = "+" + quoteIdentifier(column)
	}
	rows, err := db.Query("SELECT " + strings.Join(selected, ", ") + " FROM " + quoteIdentifier(table))
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	values, targets := make([]any, len(columns)), make([]any, len(columns))
	for i := range values {
		targets[i] = &values[i]
	}
	for rows.Next() {
		if err := rows.Scan(targets...); err != nil {
			return nil, err
		}
		fields := make([]string, len(columns))
		for i, value := range values {
			fields[i] = columns[i] + "=" + r.formatValue(table+"."+columns[i], value, held)
		}
		shown = append(shown, strings.Join(fields, " "))
	}
	return shown, rows.Err()
}

// queryTexts returns the one text column of each row query answers.
func queryTexts(db *sql.DB, query string) (texts []string, err error) {
	rows, err := db.Query(query)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return nil, err
		}
		texts = append(texts, text)
	}
	return texts, rows.Err()
}

// listColumns are table's columns, in order.
func listColumns(db *sql.DB, table string) (columns []string, err error) {
	rows, err := db.Query("SELECT * FROM " + quoteIdentifier(table) + " LIMIT 0")
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	return rows.Columns()
}

func quoteIdentifier(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

// formatValue shows one value of the column at path: text quoted, so no value can start a line of its own, and a blob
// by its size and the readable runs in it, where a serialised message's text shows.
func (r *DatabaseReview) formatValue(path string, value any, held *[][]byte) string {
	switch value := value.(type) {
	case nil:
		return "NULL"
	case int64:
		if readsAsRealTime(value) {
			r.Times[path]++
		}
		return strconv.FormatInt(value, 10)
	case float64:
		return strconv.FormatFloat(value, 'g', -1, 64)
	case string:
		*held = append(*held, []byte(value))
		return strconv.Quote(value)
	case []byte:
		*held = append(*held, value)
		shown := fmt.Sprintf("blob(%d bytes)", len(value))
		for _, run := range findReadableRuns(value) {
			shown += " " + strconv.Quote(string(value[run.start:run.end]))
		}
		return shown
	default:
		return fmt.Sprintf("%T(%v)", value, value)
	}
}

// readableRun is the byte range of a run of at least minResidue readable characters: graphic runes of valid UTF-8,
// spaces among them.
type readableRun struct{ start, end int }

// findReadableRuns returns every readable run in b, in order.
func findReadableRuns(b []byte) []readableRun {
	var runs []readableRun
	start, count := 0, 0
	for i := 0; i <= len(b); {
		r, size := utf8.RuneError, 1
		if i < len(b) {
			r, size = utf8.DecodeRune(b[i:])
		}
		if r != utf8.RuneError && unicode.IsGraphic(r) {
			if count == 0 {
				start = i
			}
			count++
		} else {
			if count >= minResidue {
				runs = append(runs, readableRun{start, i})
			}
			count = 0
		}
		i += size
	}
	return runs
}

// findResidue returns the readable runs in a database's bytes that none of held (its schema, texts and blobs) accounts
// for, each by its offset: what a deleted row, a free page or a page's free space still holds. Each held value of a
// run's length is blanked out of the bytes first, longest first, so values a record holds side by side do not read as
// one run; a run that is part of one held value, as a long value's piece on an overflow page is, is accounted for too.
func findResidue(file []byte, held [][]byte) []string {
	blank := bytes.Clone(file)
	values := slices.SortedFunc(slices.Values(held), func(a, b []byte) int { return cmp.Compare(len(b), len(a)) })
	for _, value := range slices.CompactFunc(values, bytes.Equal) {
		if len(value) < minResidue {
			continue
		}
		for at := 0; ; {
			found := bytes.Index(blank[at:], value)
			if found < 0 {
				break
			}
			clear(blank[at+found : at+found+len(value)])
			at += found + len(value)
		}
	}
	joined := bytes.Join(held, []byte{0})
	var residue []string
	for _, run := range findReadableRuns(blank) {
		if text := blank[run.start:run.end]; !bytes.Contains(joined, text) {
			residue = append(residue, fmt.Sprintf("offset %d: %s", run.start, strconv.Quote(string(text))))
		}
	}
	return residue
}

func (r DatabaseReview) String() string {
	var out strings.Builder
	rows := 0
	for _, table := range r.Tables {
		rows += len(table.Rows)
	}
	fmt.Fprintf(&out, "database digest %s: %d pages of %d bytes, %d free; %d tables, %d rows\n",
		r.Digest, r.Pages, r.PageSize, r.FreePages, len(r.Tables), rows)
	if len(r.Anomalies) > 0 {
		fmt.Fprintf(&out, "ANOMALIES: %d, so its rows may not be all its bytes hold (approval refuses):\n", len(r.Anomalies))
		for _, anomaly := range r.Anomalies {
			fmt.Fprintf(&out, "  %s\n", anomaly)
		}
	}
	out.WriteString("schema, every entry:\n")
	for _, entry := range r.Schema {
		fmt.Fprintf(&out, "  %s\n", entry)
	}
	for _, table := range r.Tables {
		fmt.Fprintf(&out, "table %s, %d rows (check none holds a real name, word or number):\n", strconv.Quote(table.Name), len(table.Rows))
		for _, row := range table.Rows {
			fmt.Fprintf(&out, "  %s\n", row)
		}
	}
	writeReviewCounts(&out, "integers that read as a real time, by column (check none dates a real event)", r.Times)
	if len(r.Residue) > 0 {
		fmt.Fprintf(&out, "readable bytes no row holds: %d (a deleted row's or a free page's; check none is content):\n", len(r.Residue))
		for _, residue := range r.Residue {
			fmt.Fprintf(&out, "  %s\n", residue)
		}
	}
	return out.String()
}
