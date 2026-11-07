package authzcheck

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/mattn/go-sqlite3"

	"telephone.computer/server/store/control"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/workspace"
)

const (
	// door is the one package that reads the guarded tables, as its folder under the repository's root.
	door = "server/authz"
	// queries is control.db's queries file, which sqlc makes controldb's methods of.
	queries = "server/store/control/queries.sql"
)

// guarded are the tables only the door reads.
var guarded = []string{"space_members", "space_assignments"}

// named matches a guarded table's name in SQL.
var named = regexp.MustCompile(`\b(` + strings.Join(guarded, "|") + `)\b`)

// header is a query's header in a sqlc queries file, which names the query's method.
var header = regexp.MustCompile(`(?m)^--\s*name:\s*(\w+)\s+:\w+`)

// parameter is a sqlc macro that names a parameter, which SQLite reads as @name.
var parameter = regexp.MustCompile(`sqlc\.(?:arg|narg|slice)\(\s*'?(\w+)'?\s*\)`)

// access is what SQLite reports of a statement as it prepares it: the tables it reads and writes, whether it holds a
// SELECT, and whether it returns rows.
type access struct {
	reads, writes    map[string]bool
	selects, returns bool
}

// prepare returns what SQLite reports of statement, prepared on db's schema and never run: the tables its authorizer
// reports an SQLITE_READ of, and an SQLITE_INSERT, SQLITE_UPDATE or SQLITE_DELETE of; whether it reports an
// SQLITE_SELECT; and whether the statement's program has a ResultRow, as a SELECT's and a RETURNING clause's do.
func prepare(ctx context.Context, db *sql.DB, statement string) (access, error) {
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

// readers returns, for each query in file, a sqlc queries file, that reads a guarded table, its name and the table,
// as SQLite reports them on db's schema. A query that writes a guarded table reads it only through a SELECT or by
// returning rows: what else it reads tells its caller only how many rows it changed.
func readers(ctx context.Context, db *sql.DB, file string) ([]string, error) {
	headers := header.FindAllStringSubmatchIndex(file, -1)
	var out []string
	for i, h := range headers {
		end := len(file)
		if i+1 < len(headers) {
			end = headers[i+1][0]
		}
		name := file[h[2]:h[3]]
		a, err := prepare(ctx, db, parameter.ReplaceAllString(file[h[0]:end], "@$1"))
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

// No query of control.db's queries.sql reads space_members or space_assignments, as SQLite reports what each reads on
// the migrated control.db; the door's queries do, so the check sees them.
func TestNoControlQueryReadsMembershipOrAssignment(t *testing.T) {
	t.Parallel()
	db := sqlitetest.Migrated(t, control.Migrations)
	for file, want := range map[string]bool{queries: false, door + "/queries.sql": true} {
		text, err := os.ReadFile(filepath.Join("..", "..", filepath.FromSlash(file)))
		if err != nil {
			t.Fatal(err)
		}
		found, err := readers(t.Context(), db, string(text))
		switch {
		case err != nil:
			t.Fatal(err)
		case want && len(found) == 0:
			t.Errorf("SQLite reports no query of %s reads a guarded table, so the check sees no reads", file)
		case !want:
			for _, f := range found {
				t.Errorf("%s: %s, which only %s reads: move the query to %s/queries.sql, behind authz.Check", file, f,
					door, door)
			}
		}
	}
}

// schema is a database of the guarded tables and two others, with a view of a guarded table and one of another.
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
			got, err := readers(t.Context(), sqlitetest.Migrated(t, schema), tc.sql)
			if err != nil || !slices.Equal(got, tc.want) {
				t.Errorf("readers = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
}

// views returns each view and trigger of db's schema that names a guarded table.
func views(ctx context.Context, db *sql.DB) ([]string, error) {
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
	found, err := views(t.Context(), sqlitetest.Migrated(t, control.Migrations))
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
	db := sqlitetest.Migrated(t, fstest.MapFS{"0001_baseline.sql": {Data: []byte(`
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
	got, err := views(t.Context(), db)
	want := []string{
		"trigger copying names space_members", "view members names space_members",
		"trigger reading names space_assignments",
	}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("views = %q, %v; want %q", got, err, want)
	}
}

// literals returns each string in the hand-written Go of root's workspace modules, outside the door and its tests,
// that names a guarded table.
func literals(t *testing.T, root string) []string {
	t.Helper()
	modules, err := workspace.Modules(root)
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	var out []string
	for _, module := range modules {
		err := filepath.WalkDir(filepath.Join(root, filepath.FromSlash(module)), func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return err
			}
			rel = filepath.ToSlash(rel)
			if d.IsDir() {
				if d.Name() == "testdata" || scope.InGen(rel+"/") || scope.Within(rel, door) {
					return filepath.SkipDir
				}
				return nil
			}
			if !strings.HasSuffix(rel, ".go") || strings.HasSuffix(rel, "_test.go") {
				return nil
			}
			file, err := parser.ParseFile(fset, p, nil, parser.SkipObjectResolution)
			if err != nil {
				return err
			}
			ast.Inspect(file, func(node ast.Node) bool {
				if lit, ok := node.(*ast.BasicLit); ok && lit.Kind == token.STRING && named.MatchString(lit.Value) {
					out = append(out, fmt.Sprintf("%s:%d: SQL naming %s, which only %s reads: decide through "+
						"authz.Check, and write through a query in %s", rel, fset.Position(lit.Pos()).Line,
						named.FindString(lit.Value), door, queries))
				}
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	return out
}

// No hand-written Go outside server/authz names space_members or space_assignments in SQL of its own.
func TestNoSQLOutsideAuthzNamesMembershipOrAssignment(t *testing.T) {
	t.Parallel()
	for _, problem := range literals(t, filepath.Join("..", "..")) {
		t.Error(problem)
	}
}

// Outside the door, SQL that names a guarded table fails; the door's own code, tests, generated code and test data do
// not, and neither does a module go.work does not use.
func TestSQLNamingAGuardedTablePastTheDoorFails(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"go.work":                        "go 1.27.0\n\nuse (\n\t./server\n\t./shared\n)\n",
		"server/authz/authz.go":          "package authz\n\nconst sql = \"SELECT 1 FROM space_members\"\n",
		"server/spaces/raw.go":           "package spaces\n\nconst sql = `\n  SELECT 1 FROM space_assignments`\n",
		"server/spaces/spaces_test.go":   "package spaces\n\nconst sql = \"space_members\"\n",
		"server/store/gen/queries.go":    "package gen\n\nconst role = \"SELECT role FROM space_members\"\n",
		"server/spaces/testdata/case.go": "package spaces\n\nconst sql = \"space_members\"\n",
		"shared/other/other.go":          "package other\n\nvar tables = []string{\"spaces\", \"space_members\"}\n",
		"packages/v1/v1.go":              "package v1\n\nconst sql = \"space_members\"\n",
	})
	want := []string{
		"server/spaces/raw.go:3: SQL naming space_assignments, which only server/authz reads",
		"shared/other/other.go:3: SQL naming space_members, which only server/authz reads",
	}
	got := literals(t, root)
	slices.Sort(got)
	if len(got) != len(want) {
		t.Fatalf("problems:\n%s\nwant %d, starting:\n%s", strings.Join(got, "\n"), len(want), strings.Join(want, "\n"))
	}
	for i := range want {
		if !strings.HasPrefix(got[i], want[i]) {
			t.Errorf("problem %d = %s, want it to start %s", i, got[i], want[i])
		}
	}
}
