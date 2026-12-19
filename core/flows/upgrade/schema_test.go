package upgrade_test

import (
	"database/sql"
	"fmt"
	"net/url"
	"strings"
	"testing"
)

// checkSameSchema fails t for each table, column, index, foreign key, trigger or view that the upgraded file at
// upgraded and a new install's file at fresh do not both hold. A store's runner counts a migration it lacks as run, so
// only a missing column or index shows that one was dropped. The comparison is of structure, not of each statement's
// text: a column a migration adds sits last and in other words than a new install's statement gives it.
func checkSameSchema(t *testing.T, name, upgraded, fresh string) {
	got, want := describeSchema(t, upgraded), describeSchema(t, fresh)
	for _, line := range sortKeys(want) {
		if !got[line] {
			t.Errorf("%s: an upgraded file lacks what a new install holds: %s", name, line)
		}
	}
	for _, line := range sortKeys(got) {
		if !want[line] {
			t.Errorf("%s: an upgraded file holds what a new install does not: %s", name, line)
		}
	}
}

// describeSchema returns a line for each column, index, foreign key, trigger and view of the SQLite file at path, read
// from SQLite's own catalogue. An index SQLite makes for a key has a name by its place among the table's constraints,
// so such an index is named by its columns.
func describeSchema(t *testing.T, path string) map[string]bool {
	db, err := sql.Open("sqlite3", (&url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro"}).String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	}()
	lines := map[string]bool{}
	for _, query := range []string{
		`SELECT 'table ' || m.name || ' column ' || c.name || ' ' || c.type || ' notnull=' || c."notnull" ||
			' default=' || coalesce(c.dflt_value, 'none') || ' pk=' || c.pk
		FROM sqlite_master m JOIN pragma_table_info(m.name) c
		WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`,
		`SELECT 'table ' || m.name || ' foreign key ' || f."from" || ' -> ' || f."table" || '.' ||
			coalesce(f."to", 'its key') || ' on update ' || f.on_update || ' on delete ' || f.on_delete
		FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
		WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`,
		`SELECT m.type || ' ' || m.name || ' on ' || m.tbl_name FROM sqlite_master m
		WHERE m.type IN ('trigger', 'view')`,
	} {
		for _, line := range querySchema(t, db, query) {
			lines[line] = true
		}
	}
	labels := map[string]string{}
	columns := map[string][]string{}
	for _, row := range querySchema(t, db, `SELECT l.name || char(9) || 'table ' || m.name || ' index ' ||
			CASE WHEN l.origin = 'c' THEN l.name ELSE 'for its ' || l.origin END ||
			' unique=' || l."unique" || ' partial=' || l.partial || char(9) || coalesce(i.name, 'an expression')
		FROM sqlite_master m JOIN pragma_index_list(m.name) l JOIN pragma_index_info(l.name) i
		WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'
		ORDER BY m.name, l.name, i.seqno`) {
		fields := strings.Split(row, "\t")
		labels[fields[0]] = fields[1]
		columns[fields[0]] = append(columns[fields[0]], fields[2])
	}
	for index, label := range labels {
		lines[fmt.Sprintf("%s (%s)", label, strings.Join(columns[index], ", "))] = true
	}
	return lines
}

// querySchema returns the one text column of each row query reads.
func querySchema(t *testing.T, db *sql.DB, query string) []string {
	rows, err := db.QueryContext(t.Context(), query)
	if err != nil {
		t.Fatal(err)
	}
	var lines []string
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatal(err)
		}
		lines = append(lines, line)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return lines
}
