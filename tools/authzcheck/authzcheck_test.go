package authzcheck

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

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

// guarded names the tables only the door reads.
var guarded = regexp.MustCompile(`\b(space_members|space_assignments)\b`)

// writes matches SQL that ends just before the name of the table its statement writes.
var writes = regexp.MustCompile(`(?i)\b(insert(\s+or\s+\w+)?\s+into|replace\s+into|update(\s+or\s+\w+)?|delete\s+from)\s+$`)

// header is a query's header in a sqlc queries file, which names the query's method.
var header = regexp.MustCompile(`(?m)^--\s*name:\s*(\w+)\s+:\w+`)

// comment is an SQL line comment.
var comment = regexp.MustCompile(`--[^\n]*`)

// readers returns the names of the queries in sql, a sqlc queries file, that read a guarded table: that name one
// anywhere but as the table they write.
func readers(sql string) []string {
	headers := header.FindAllStringSubmatchIndex(sql, -1)
	var names []string
	for i, h := range headers {
		end := len(sql)
		if i+1 < len(headers) {
			end = headers[i+1][0]
		}
		body := comment.ReplaceAllString(sql[h[1]:end], "")
		for _, at := range guarded.FindAllStringIndex(body, -1) {
			if !writes.MatchString(body[:at[0]]) {
				names = append(names, sql[h[2]:h[3]])
				break
			}
		}
	}
	return names
}

// problems returns each place in the hand-written Go of root's workspace modules, outside the door and its tests,
// that calls one of readers or names a guarded table in a string.
func problems(t *testing.T, root string, readers []string) []string {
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
				at := func() string { return fmt.Sprintf("%s:%d", rel, fset.Position(node.Pos()).Line) }
				switch node := node.(type) {
				case *ast.SelectorExpr:
					if slices.Contains(readers, node.Sel.Name) {
						out = append(out, fmt.Sprintf("%s: %s reads Space membership or assignment, which only %s "+
							"reads: decide through authz.Check", at(), node.Sel.Name, door))
					}
				case *ast.BasicLit:
					if node.Kind == token.STRING && guarded.MatchString(node.Value) {
						out = append(out, fmt.Sprintf("%s: SQL naming %s, which only %s reads: decide through "+
							"authz.Check, and write through a query in %s", at(), guarded.FindString(node.Value), door,
							queries))
					}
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

// No hand-written Go outside server/authz reads space_members or space_assignments: through a query that reads them,
// or through SQL of its own.
func TestOnlyAuthzReadsMembershipOrAssignment(t *testing.T) {
	t.Parallel()
	sql, err := os.ReadFile(filepath.Join("..", "..", filepath.FromSlash(queries)))
	if err != nil {
		t.Fatal(err)
	}
	found := readers(string(sql))
	if len(found) == 0 {
		t.Fatalf("%s holds no query that reads a guarded table, so the rule checks nothing", queries)
	}
	for _, problem := range problems(t, filepath.Join("..", ".."), found) {
		t.Error(problem)
	}
}

// A query reads a guarded table wherever it names it but as the table it writes, a subquery of a write included.
func TestAQueryReadsAGuardedTableUnlessItWritesIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		sql  string
		want []string
	}{
		"a select":         {"-- name: Role :one\nSELECT role FROM space_members WHERE user_id = ?;", []string{"Role"}},
		"a join":           {"-- name: Chats :many\nSELECT 1 FROM spaces AS s JOIN space_assignments AS a ON 1;", []string{"Chats"}},
		"an insert":        {"-- name: Add :exec\nINSERT INTO space_members (space_id) VALUES (?);", nil},
		"an insert or ...": {"-- name: Add :exec\nINSERT OR IGNORE INTO space_assignments (space_id) VALUES (?);", nil},
		"an update":        {"-- name: Off :exec\nUPDATE space_members SET select_all_since = 0 WHERE user_id = ?;", nil},
		"a delete":         {"-- name: Take :exec\nDELETE FROM space_assignments WHERE chat_key = ?;", nil},
		"a write that reads": {"-- name: Copy :exec\nINSERT INTO spaces (id) SELECT space_id FROM space_members;",
			[]string{"Copy"}},
		"a delete that reads": {"-- name: Drop :exec\nDELETE FROM spaces WHERE id IN (\n  SELECT space_id FROM\n" +
			"  space_members);", []string{"Drop"}},
		"a name in a comment alone": {"-- name: Users :many\n-- unlike space_members\nSELECT id FROM users;", nil},
		"another table":             {"-- name: Users :many\nSELECT id FROM space_members_old;", nil},
		"each query alone": {"-- name: Add :exec\nINSERT INTO space_members (space_id) VALUES (?);\n\n" +
			"-- name: Role :one\nSELECT role FROM space_members;", []string{"Role"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := readers(tc.sql); !slices.Equal(got, tc.want) {
				t.Errorf("readers = %q, want %q", got, tc.want)
			}
		})
	}
}

// Outside the door, a call to a reader fails, and so does SQL that names a guarded table; the door's own code, tests,
// generated code and test data do not, and neither does a module go.work does not use.
func TestAReadPastTheDoorFails(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"go.work":                        "go 1.27.0\n\nuse (\n\t./server\n\t./shared\n)\n",
		"server/authz/authz.go":          "package authz\n\nfunc f() { q.Role(ctx, \"SELECT 1 FROM space_members\") }\n",
		"server/spaces/spaces.go":        "package spaces\n\nfunc f() { q.Role(ctx) }\n",
		"server/spaces/raw.go":           "package spaces\n\nconst sql = `\n  SELECT 1 FROM space_assignments`\n",
		"server/spaces/write.go":         "package spaces\n\nfunc f() { q.Add(ctx) }\n",
		"server/spaces/spaces_test.go":   "package spaces\n\nfunc g() { q.Role(ctx, \"space_members\") }\n",
		"server/store/gen/queries.go":    "package gen\n\nconst role = \"SELECT role FROM space_members\"\n",
		"server/spaces/testdata/case.go": "package spaces\n\nfunc f() { q.Role(ctx) }\n",
		"shared/other/other.go":          "package other\n\nvar Role = x.Role\n",
		"packages/v1/v1.go":              "package v1\n\nfunc f() { q.Role(ctx) }\n",
	})
	want := []string{
		"server/spaces/raw.go:3: SQL naming space_assignments, which only server/authz reads",
		"server/spaces/spaces.go:3: Role reads Space membership or assignment, which only server/authz reads",
		"shared/other/other.go:3: Role reads Space membership or assignment",
	}
	got := problems(t, root, []string{"Role"})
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
