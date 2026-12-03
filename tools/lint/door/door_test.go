package door

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/mattn/go-sqlite3"

	"telephone.computer/server/store/control"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/sqlc"
	"telephone.computer/tools/lint/tables"
)

// queries is control.db's queries file, which sqlc makes controldb's methods of.
const queries = "server/store/control/queries.sql"

// door returns the one package that reads the guarded tables, as its folder under the repository's root (lint.yml's
// place door); guarded are the tables only it reads, and named matches one's name in SQL, both tables's, whose
// analyzer holds every string of product code outside the door to them.
var (
	door    = scope.ShortenPath(scope.Door)
	guarded = tables.Tables
	named   = tables.Named
)

// parameterPattern matches a sqlc macro that names a parameter, which SQLite reads as @name.
var parameterPattern = regexp.MustCompile(`sqlc\.(?:arg|narg|slice)\(\s*'?(\w+)'?\s*\)`)

// access is what SQLite reports of a statement as it prepares it: the tables it reads and writes, whether it holds a
// SELECT, and whether it returns rows.
type access struct {
	reads, writes    map[string]bool
	selects, returns bool
}

// prepareStatement returns what SQLite reports of statement, prepared on db's schema and never run: the tables its
// authorizer reports an SQLITE_READ of, and an SQLITE_INSERT, SQLITE_UPDATE or SQLITE_DELETE of; whether it reports
// an SQLITE_SELECT; and whether the statement's program has a ResultRow, as a SELECT's and a RETURNING clause's do.
func prepareStatement(ctx context.Context, db *sql.DB, statement string) (access, error) {
	conn, err := db.Conn(ctx)
	if err != nil {
		return access{}, err
	}
	a := access{reads: map[string]bool{}, writes: map[string]bool{}}
	err = conn.Raw(func(driverConn any) error {
		c := driverConn.(*sqlite3.SQLiteConn)
		c.RegisterAuthorizer(func(op int, table, _, _ string) int {
			switch op {
			case sqlite3.SQLITE_READ:
				a.reads[table] = true
			case sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE:
				a.writes[table] = true
			case sqlite3.SQLITE_SELECT:
				a.selects = true
			}
			return sqlite3.SQLITE_OK
		})
		defer c.RegisterAuthorizer(nil)
		// EXPLAIN compiles the statement as it stands, and running it lists the program without running that.
		stmt, err := c.PrepareContext(ctx, "EXPLAIN "+statement)
		if err != nil {
			return err
		}
		rows, err := stmt.(driver.StmtQueryContext).QueryContext(ctx, nil)
		if err != nil {
			return errors.Join(err, stmt.Close())
		}
		op := make([]driver.Value, len(rows.Columns()))
		for err = rows.Next(op); err == nil; err = rows.Next(op) {
			a.returns = a.returns || op[1] == "ResultRow"
		}
		if errors.Is(err, io.EOF) {
			err = nil
		}
		return errors.Join(err, rows.Close(), stmt.Close())
	})
	return a, errors.Join(err, conn.Close())
}

// findReaders returns, for each query in file, a sqlc queries file, that reads a guarded table, its name and the table,
// as SQLite reports them on db's schema. A query that writes a guarded table reads it only through a SELECT or by
// returning rows: what else it reads tells its caller only how many rows it changed.
func findReaders(ctx context.Context, db *sql.DB, file string) ([]string, error) {
	headers := sqlc.QueryHeader.FindAllStringSubmatchIndex(file, -1)
	var out []string
	for i, h := range headers {
		end := len(file)
		if i+1 < len(headers) {
			end = headers[i+1][0]
		}
		name := file[h[2]:h[3]]
		a, err := prepareStatement(ctx, db, parameterPattern.ReplaceAllString(file[h[0]:end], "@$1"))
		if err != nil {
			return nil, fmt.Errorf("prepare %s: %w", name, err)
		}
		for _, table := range guarded {
			if a.reads[table] && (!a.writes[table] || a.selects || a.returns) {
				out = append(out, name+" reads "+table)
			}
		}
	}
	return out, nil
}

// controlSchema is control.db's migrations folder, which an entry of sqlc.yaml over control.db names among its schema.
const controlSchema = "server/store/control"

// listControlQueries returns the queries paths, a file or a folder each, of every entry of config, a sqlc.yaml, whose
// schema is control.db's, however the entry spells it: the folder or a migration in it. Each is a set of methods sqlc
// makes over control.db.
func listControlQueries(config []byte) ([]string, error) {
	entries, err := sqlc.Parse(config)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, e := range entries {
		if slices.ContainsFunc(e.Schema, func(s string) bool { return scope.IsWithin(path.Clean(s), controlSchema) }) {
			out = append(out, e.Queries...)
		}
	}
	return out, nil
}

// listSQLFiles returns the paths to read the queries files by that listed, a path from the repository's root, names: a
// listed file through fixture.FindOutside, and each .sql file of a listed folder under fixture.FindRepositoryRoot, as
// no symlink stands for a file a folder adds.
func listSQLFiles(t *testing.T, listed string) []string {
	t.Helper()
	root := fixture.FindRepositoryRoot(t)
	files, err := sqlc.ListQueryFiles(root, listed)
	if err != nil {
		t.Fatal(err)
	}
	for i, file := range files {
		if file == path.Clean(listed) {
			files[i] = fixture.FindOutside(t, file)
		} else {
			files[i] = filepath.Join(root, filepath.FromSlash(file))
		}
	}
	return files
}

// No query of an entry of sqlc.yaml over control.db reads space_members or space_assignments, as SQLite reports what
// each reads on the migrated control.db, unless the entry's queries are the door's; the door's do, so the check sees
// them. Every such entry is checked, so a new one, as billing's will be, is held to the door from its first query. It
// reads sqlc.yaml, and each queries file it names, through fixture.FindOutside.
func TestNoControlQueryReadsMembershipOrAssignment(t *testing.T) {
	t.Parallel()
	config, err := os.ReadFile(fixture.FindOutside(t, "sqlc.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	paths, err := listControlQueries(config)
	if err != nil || !slices.Contains(paths, queries) || !slices.Contains(paths, door+"/queries.sql") {
		t.Fatalf("sqlc.yaml's entries over control.db read %q, %v; want %s and %s/queries.sql among them", paths, err,
			queries, door)
	}
	db := templates.OpenMigrated(t, control.Migrations)
	doorReads := 0
	for _, listed := range paths {
		for _, file := range listSQLFiles(t, listed) {
			text, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			found, err := findReaders(t.Context(), db, string(text))
			if err != nil {
				t.Fatalf("%s: %v", listed, err)
			}
			if strings.HasPrefix(listed, door+"/") {
				doorReads += len(found)
				continue
			}
			for _, f := range found {
				t.Errorf("%s: %s, which only %s reads: move the query to %s/queries.sql, behind authz.Check", listed, f,
					door, door)
			}
		}
	}
	if doorReads == 0 {
		t.Errorf("SQLite reports no query of %s reads a guarded table, so the check sees no reads", door)
	}
}

// Each entry of sqlc.yaml over control.db's schema is listed, the door's and any new one's among them, whether it
// names its schema as a list or alone, and as ./ before it, a slash after it or one migration in it; an entry over
// another database's schema, or a folder whose name only starts the same, is not.
func TestEveryEntryOverControlIsListed(t *testing.T) {
	t.Parallel()
	got, err := listControlQueries([]byte(`version: "2"
sql:
  - schema: [core/store, shared/database/schema.sql]
    queries: core/store/queries.sql
  - schema: [server/store/control, shared/database/schema.sql]
    queries: server/store/control/queries.sql
  - schema: [server/store/control, shared/database/schema.sql]
    queries: server/authz/queries.sql
  - schema: server/store/control
    queries: [server/billing/queries.sql, server/billing/more]
  - schema: [./server/store/control, shared/database/schema.sql]
    queries: server/dotted/queries.sql
  - schema: server/store/control/
    queries: server/slashed/queries.sql
  - schema: [server/store/control/0001_baseline.sql]
    queries: server/baseline/queries.sql
  - schema: [server/store/tenant, shared/database/schema.sql]
    queries: server/store/tenant/queries.sql
  - schema: server/store/control_old
    queries: server/old/queries.sql
`))
	want := []string{
		"server/store/control/queries.sql", "server/authz/queries.sql", "server/billing/queries.sql",
		"server/billing/more", "server/dotted/queries.sql", "server/slashed/queries.sql", "server/baseline/queries.sql",
	}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("listControlQueries = %q, %v; want %q", got, err, want)
	}
}

// schema returns a database of the guarded tables and two others, with a view of a guarded table and one of another.
var schema = fstest.MapFS{"0001_baseline.sql": {Data: []byte(`
CREATE TABLE spaces (id TEXT PRIMARY KEY);
CREATE TABLE users (id TEXT PRIMARY KEY);
CREATE TABLE space_members (space_id TEXT, user_id TEXT, role TEXT, select_all_since INTEGER,
  PRIMARY KEY (space_id, user_id));
CREATE TABLE space_assignments (space_id TEXT, owner_id TEXT, chat_key TEXT,
  PRIMARY KEY (space_id, owner_id, chat_key));
CREATE VIEW members AS SELECT space_id, user_id FROM space_members;
CREATE VIEW ids AS SELECT id FROM spaces;
`)}}

// A query reads a guarded table when SQLite reports it reads it, unless it writes that table, holds no SELECT and
// returns no rows: through a view, a subquery or a RETURNING clause, it reads.
func TestAQueryReadsAGuardedTableUnlessItWritesIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		sql  string
		want []string
	}{
		"a select": {"-- name: Role :one\nSELECT role FROM space_members WHERE user_id = ?;",
			[]string{"Role reads space_members"}},
		"a join": {"-- name: Chats :many\nSELECT 1 FROM spaces AS s JOIN space_assignments AS a ON a.space_id = s.id;",
			[]string{"Chats reads space_assignments"}},
		"a view": {"-- name: Members :many\nSELECT user_id FROM members;",
			[]string{"Members reads space_members"}},
		"another view": {"-- name: Spaces :many\nSELECT id FROM ids;", nil},
		"an insert":    {"-- name: Add :exec\nINSERT INTO space_members (space_id) VALUES (@space_id);", nil},
		"an insert that keeps a row": {"-- name: Assign :execrows\nINSERT INTO space_assignments (space_id, owner_id, " +
			"chat_key) VALUES (?, ?, ?) ON CONFLICT (space_id, owner_id, chat_key) DO NOTHING;", nil},
		"an update": {"-- name: Off :execrows\nUPDATE space_members SET select_all_since = 0\n" +
			"WHERE user_id = @user_id AND select_all_since != 0;", nil},
		"a delete": {"-- name: Take :execrows\nDELETE FROM space_assignments WHERE chat_key = ?;", nil},
		"a delete that returns what it read": {"-- name: Take :many\nDELETE FROM space_assignments " +
			"WHERE space_id = ? RETURNING chat_key;", []string{"Take reads space_assignments"}},
		"an update that returns": {"-- name: Promote :one\nUPDATE space_members SET role = 'owner' WHERE user_id = ? " +
			"RETURNING space_id;", []string{"Promote reads space_members"}},
		"a write that reads": {"-- name: Copy :exec\nINSERT INTO spaces (id) SELECT space_id FROM space_members;",
			[]string{"Copy reads space_members"}},
		"a delete that reads": {"-- name: Drop :exec\nDELETE FROM spaces WHERE id IN (\n  SELECT space_id FROM\n" +
			"  space_members);", []string{"Drop reads space_members"}},
		"a write that reads the table it writes": {"-- name: Promote :exec\nUPDATE space_members SET role = 'owner' " +
			"WHERE space_id IN (SELECT space_id FROM space_members WHERE user_id = ?);",
			[]string{"Promote reads space_members"}},
		"a write of one that reads the other": {"-- name: Purge :exec\nDELETE FROM space_assignments " +
			"WHERE owner_id IN (SELECT user_id FROM space_members);",
			[]string{"Purge reads space_members", "Purge reads space_assignments"}},
		"a parameter sqlc names": {"-- name: Roles :many\nSELECT role FROM space_members\n" +
			"WHERE user_id = sqlc.arg(user_id) AND space_id IN (sqlc.slice('spaces'));", []string{"Roles reads space_members"}},
		"a name in a comment alone": {"-- name: Users :many\n-- unlike space_members\nSELECT id FROM users;", nil},
		"each query alone": {"-- name: Add :exec\nINSERT INTO space_members (space_id) VALUES (?);\n\n" +
			"-- name: Role :one\nSELECT role FROM space_members;", []string{"Role reads space_members"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := findReaders(t.Context(), templates.OpenMigrated(t, schema), tc.sql)
			if err != nil || !slices.Equal(got, tc.want) {
				t.Errorf("findReaders = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
}

// listViews returns each view and trigger of db's schema that names a guarded table.
func listViews(ctx context.Context, db *sql.DB) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT type, name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger')
		ORDER BY name`)
	if err != nil {
		return nil, err
	}
	var out []string
	for rows.Next() {
		var kind, name, ddl string
		if err := rows.Scan(&kind, &name, &ddl); err != nil {
			return nil, errors.Join(err, rows.Close())
		}
		if table := named.FindString(ddl); table != "" {
			out = append(out, kind+" "+name+" names "+table)
		}
	}
	return out, errors.Join(rows.Err(), rows.Close())
}

// No view or trigger of control.db names space_members or space_assignments.
func TestNoViewOrTriggerOfControlNamesMembershipOrAssignment(t *testing.T) {
	t.Parallel()
	found, err := listViews(t.Context(), templates.OpenMigrated(t, control.Migrations))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range found {
		t.Errorf("control.db's %s, which only %s reads: hand-written SQL could read it through a view, and a trigger "+
			"could copy it out", f, door)
	}
}

// A view or trigger that names a guarded table fails, whether a trigger fires on it or reads it; one that names
// neither passes.
func TestAViewOrTriggerNamingAGuardedTableFails(t *testing.T) {
	t.Parallel()
	db := templates.OpenMigrated(t, fstest.MapFS{"0001_baseline.sql": {Data: []byte(`
CREATE TABLE spaces (id TEXT PRIMARY KEY);
CREATE TABLE copy (user_id TEXT);
CREATE TABLE space_members (space_id TEXT, user_id TEXT);
CREATE TABLE space_assignments (space_id TEXT, chat_key TEXT);
CREATE VIEW members AS SELECT user_id FROM space_members;
CREATE VIEW ids AS SELECT id FROM spaces;
CREATE TRIGGER copying AFTER INSERT ON space_members BEGIN INSERT INTO copy VALUES (new.user_id); END;
CREATE TRIGGER reading AFTER INSERT ON spaces BEGIN INSERT INTO copy SELECT chat_key FROM space_assignments; END;
CREATE TRIGGER clearing AFTER DELETE ON spaces BEGIN DELETE FROM copy; END;
`)}})
	got, err := listViews(t.Context(), db)
	want := []string{
		"trigger copying names space_members", "view members names space_members",
		"trigger reading names space_assignments",
	}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("listViews = %q, %v; want %q", got, err, want)
	}
}
