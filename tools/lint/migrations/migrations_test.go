package migrations

import (
	"database/sql"
	"database/sql/driver"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	_ "telephone.computer/core/api/gen/core/v1" // registers the enums a tag may name
	corestore "telephone.computer/core/store"
	_ "telephone.computer/server/gen/server/v1" // registers the server's own enums, such as the deferred table's kinds
	serverstore "telephone.computer/server/store"
	"telephone.computer/server/store/control"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/database"
	_ "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/tokenizer"
	_ "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/sqlc"
)

// databases are every database's migrations, by their directory, which sqlc.yaml names as the database's schema.
var databases = map[string]migrationSet{
	"server/store/control": {control.Migrations, templates.New(serverstore.OpenControl).OpenSchema},
	"server/store/tenant":  {tenant.Migrations, templates.New(serverstore.OpenTenant).OpenSchema},
	"core/store":           {corestore.Migrations, templates.New(corestore.Open).OpenSchema},
}

// A database is its migrations, and its schema: the file its product's opener makes of them at start, whose
// connections have the functions a migration may call.
type migrationSet struct {
	migrations fs.FS
	schema     func(testing.TB) *sql.DB
}

// migrationName is a migration's file name: its four-digit number, then lower-case words, as in 0001_baseline.sql.
var migrationName = regexp.MustCompile(`^(\d{4})_[a-z0-9_]+\.sql$`)

// checkFiles reports each of a database's migrations that is misnamed, or whose number is not the version
// database.Migrate records for it: Up numbers the files by name order, so they run from 0001_baseline.sql without a
// gap.
func checkFiles(t *testing.T, migrations fs.FS) []string {
	t.Helper()
	records, err := database.ListFilesToMigrate(migrations)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) == 0 {
		return []string{"no migrations: a database starts from 0001_baseline.sql"}
	}
	var out []string
	for _, r := range records {
		if m := migrationName.FindStringSubmatch(r.Name); m == nil {
			out = append(out, r.Name+": name a migration NNNN_words.sql")
		} else if m[1] != fmt.Sprintf("%04d", r.Version) {
			out = append(out, fmt.Sprintf("%s: the next migration is number %04d", r.Name, r.Version))
		}
	}
	return out
}

// listStoreDirs lists the directories under the repository's root that hold a store's SQL files: <module>/store, or a
// directory under it.
func listStoreDirs(t *testing.T, root string) []string {
	t.Helper()
	dirs := map[string]bool{}
	for _, pattern := range []string{"*/store/*.sql", "*/store/*/*.sql"} {
		matches, err := filepath.Glob(filepath.Join(root, pattern))
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range matches {
			rel, err := filepath.Rel(root, filepath.Dir(m))
			if err != nil {
				t.Fatal(err)
			}
			dirs[filepath.ToSlash(rel)] = true
		}
	}
	return slices.Sorted(maps.Keys(dirs))
}

func readFile(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// Each database's files are named and in turn, it migrates from empty as its product opens it, and its enum columns
// match their enums. Every directory holding a store's SQL files is one of the databases. It reads sqlc.yaml from the
// repository's root (fixture.FindOutside); the store directories it globs there are rechecked by the gate's uncached
// run.
func TestEveryDatabaseMigratesFromEmptyWithEnumColumnsThatMatchTheirEnums(t *testing.T) {
	t.Parallel()
	got, want := listStoreDirs(t, fixture.FindRepositoryRoot(t)), slices.Sorted(maps.Keys(databases))
	if !slices.Equal(got, want) {
		t.Errorf("the stores' SQL files are in %v, but the databases are %v: add the new one to databases", got, want)
	}
	config := readFile(t, fixture.FindOutside(t, "sqlc.yaml"))
	for dir, d := range databases {
		t.Run(dir, func(t *testing.T) {
			t.Parallel()
			for _, problem := range checkFiles(t, d.migrations) {
				t.Error(problem)
			}
			for _, problem := range checkColumns(t, d.schema(t), config, dir) {
				t.Error(problem)
			}
		})
	}
}

// A database's files are numbered from 0001 without a gap, each named NNNN_words.sql; other files are not migrations.
func TestMigrationFilesFailWhenMisnamedOrOutOfTurn(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		files []string
		want  string
	}{
		"numbered from 0001 without a gap": {[]string{"0001_baseline.sql", "0002_a.sql", "README.md"}, ""},
		"no files":                         {nil, "no migrations: a database starts from 0001_baseline.sql"},
		"a gap":                            {[]string{"0001_baseline.sql", "0003_c.sql"}, "0003_c.sql: the next migration is number 0002"},
		"a missing baseline":               {[]string{"0002_b.sql"}, "0002_b.sql: the next migration is number 0001"},
		"a bad name":                       {[]string{"0001_Baseline.sql"}, "0001_Baseline.sql: name a migration NNNN_words.sql"},
		"a short name":                     {[]string{"1_baseline.sql"}, "1_baseline.sql: name a migration NNNN_words.sql"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			fsys := fstest.MapFS{}
			for _, f := range tc.files {
				fsys[f] = &fstest.MapFile{}
			}
			if got := strings.Join(checkFiles(t, fsys), "\n"); got != tc.want {
				t.Errorf("got  %s\nwant %s", got, tc.want)
			}
		})
	}
}

// checkPattern is a CHECK (column IN (...)), with the enum its tag names, if any.
var checkPattern = regexp.MustCompile(`(?is)CHECK\s*\(\s*(\w+)\s+IN\s*\(([^)]*)\)\s*(?:/\*\s*enum\s+([\w.]+)\s*\*/\s*)?\)`)

// column is a column whose CHECK lists names: table.column, the names, and the enum its tag names ("" for none).
type column struct {
	key, enum string
	listed    []string
}

// A statement is one of a schema's: the name of what it makes, and its SQL as written, comments included.
type statement struct{ name, sql string }

// listStatements returns every statement of db's schema: its tables, indexes, views and triggers.
func listStatements(t *testing.T, db *sql.DB) []statement {
	t.Helper()
	rows, err := db.Query(`SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := rows.Close(); err != nil {
			t.Error(err)
		}
	}()
	var out []statement
	for rows.Next() {
		var s statement
		if err := rows.Scan(&s.name, &s.sql); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// listEnumColumns returns every column of the schema whose CHECK lists names.
func listEnumColumns(schema []statement) []column {
	var columns []column
	for _, s := range schema {
		for _, m := range checkPattern.FindAllStringSubmatch(s.sql, -1) {
			var listed []string
			for _, v := range strings.Split(m[2], ",") {
				listed = append(listed, strings.Trim(strings.TrimSpace(v), "'"))
			}
			columns = append(columns, column{key: s.name + "." + m[1], enum: m[3], listed: listed})
		}
	}
	return columns
}

// literalPattern is a name a statement compares with an enum column, tagged with its enum, as a trigger's body does:
// kind = 'doorbell' /* enum server.v1.DeferredKind */.
var literalPattern = regexp.MustCompile(`'([^']*)'\s*/\*\s*enum\s+([\w.]+)\s*\*/`)

// enumTagPattern is any enum tag, which a CHECK's list or a literal must hold.
var enumTagPattern = regexp.MustCompile(`/\*\s*enum\b`)

// checkLiterals reports each tagged name of the schema that its enum's generated Value does not store, and each
// statement holding a tag that follows neither a CHECK's list nor a quoted name, which nothing would compare.
func checkLiterals(schema []statement) []string {
	var out []string
	for _, s := range schema {
		held := len(literalPattern.FindAllString(s.sql, -1))
		for _, m := range checkPattern.FindAllStringSubmatch(s.sql, -1) {
			if m[3] != "" {
				held++
			}
		}
		if held != len(enumTagPattern.FindAllString(s.sql, -1)) {
			out = append(out, s.name+": an enum tag follows neither a CHECK's list nor a quoted name: tag the name itself")
		}
		for _, m := range literalPattern.FindAllStringSubmatch(s.sql, -1) {
			want, err := listStoredNames(m[2])
			switch {
			case err != nil:
				out = append(out, fmt.Sprintf("%s: '%s': %v", s.name, m[1], err))
			case !slices.Contains(want, m[1]):
				out = append(out, fmt.Sprintf("%s: '%s' is no name %s stores %v", s.name, m[1], m[2], want))
			}
		}
	}
	return out
}

// fts5Pattern is a statement that makes an FTS5 table, and the tokenize option it names, if any.
var (
	fts5Pattern     = regexp.MustCompile(`(?is)^CREATE\s+VIRTUAL\s+TABLE\b.*\bUSING\s+fts5\s*\(`)
	tokenizePattern = regexp.MustCompile(`(?i)\btokenize\s*=\s*'([^']*)'`)
)

// checkTokenizers reports each FTS5 table of the schema whose tokenize option is not tokenizer.Tokenizer, which
// the text every index holds is written for (tokenizer.IndexText).
func checkTokenizers(schema []statement) []string {
	var out []string
	for _, s := range schema {
		if !fts5Pattern.MatchString(s.sql) {
			continue
		}
		if m := tokenizePattern.FindStringSubmatch(s.sql); m == nil || m[1] != tokenizer.Tokenizer {
			out = append(out, fmt.Sprintf("%s: an FTS5 table says tokenize = '%s', as tokenizer.IndexText writes "+
				"its text for", s.name, tokenizer.Tokenizer))
		}
	}
	return out
}

// checkColumns reports each column whose CHECK names no enum this test links, or lists other names than the enum's
// generated Value stores, each tagged name its enum does not store, and each column sqlc's rows do not carry as its
// enum.
func checkColumns(t *testing.T, db *sql.DB, config []byte, dir string) []string {
	t.Helper()
	schema := listStatements(t, db)
	columns := listEnumColumns(schema)
	out := append(checkLiterals(schema), checkTokenizers(schema)...)
	for _, c := range columns {
		want, err := listStoredNames(c.enum)
		switch {
		case err != nil:
			out = append(out, fmt.Sprintf("%s: %v", c.key, err))
		case !slices.Equal(c.listed, want):
			out = append(out, fmt.Sprintf("%s: CHECK lists %v, but %s stores %v: rebuild the table in a new migration",
				c.key, c.listed, c.enum, want))
		}
	}
	return append(out, findOverrideProblems(t, columns, config, dir)...)
}

// listStoredNames returns the names a row stores an enum's cases as: what each case's generated Value returns.
func listStoredNames(enum string) ([]string, error) {
	if enum == "" {
		return nil, fmt.Errorf("CHECK (... IN ...) names no enum: copy it from the enums.sql beside the enum's Go types")
	}
	e, err := protoregistry.GlobalTypes.FindEnumByName(protoreflect.FullName(enum))
	if err != nil {
		return nil, fmt.Errorf("the tag names %s, which is no enum this test links", enum)
	}
	var names []string
	values := e.Descriptor().Values()
	for i := range values.Len() {
		valuer, ok := e.New(values.Get(i).Number()).(driver.Valuer)
		if !ok {
			return nil, fmt.Errorf("%s has no stored names: generate its Go package with lang=go-stored", enum)
		}
		if v, err := valuer.Value(); err == nil {
			names = append(names, fmt.Sprint(v))
		}
	}
	return names, nil
}

// formatGoType writes an enum's Go type as sqlc.yaml names it: its import path, a dot and its name.
func formatGoType(e protoreflect.EnumType) string {
	t := reflect.TypeOf(e.New(0))
	return t.PkgPath() + "." + t.Name()
}

// findOverrideProblems reports each enum column that the sqlc.yaml entry for dir does not override to its enum's Go
// type, and each column that entry overrides to an enum whose CHECK does not name it. A database without an entry has
// no queries, so sqlc generates no rows for it yet.
func findOverrideProblems(t *testing.T, columns []column, config []byte, dir string) []string {
	t.Helper()
	entries, err := sqlc.Parse(config)
	if err != nil {
		t.Fatal(err)
	}
	overrides, entry := map[string]string{}, false
	for _, e := range entries {
		if slices.Contains(e.Schema, dir) {
			entry = true
			maps.Copy(overrides, e.Overrides)
		}
	}
	if !entry {
		return nil
	}
	var out []string
	carried := map[string]bool{}
	for _, col := range columns {
		if e, err := protoregistry.GlobalTypes.FindEnumByName(protoreflect.FullName(col.enum)); err == nil {
			carried[col.key] = true
			if want := formatGoType(e); overrides[col.key] != want {
				out = append(out, fmt.Sprintf("%s: sqlc.yaml must override it to %s, so its rows carry %s", col.key, want,
					col.enum))
			}
		}
	}
	enums := map[string]bool{}
	protoregistry.GlobalTypes.RangeEnums(func(e protoreflect.EnumType) bool {
		enums[formatGoType(e)] = true
		return true
	})
	for key, typ := range overrides {
		if enums[typ] && !carried[key] {
			out = append(out, fmt.Sprintf("%s: sqlc.yaml overrides it to %s, but its CHECK names no enum", key, typ))
		}
	}
	slices.Sort(out)
	return out
}

// The fixture's Kind stands for every enum, so a product enum's change never breaks this test. Its CHECK, copied from
// the generated enums.sql and carried by sqlc as the enum, passes; a stale, untagged or mistagged copy fails, and so
// does a column sqlc's rows carry as text, or as an enum it does not hold.
func TestEnumColumnsFailWhenStaleUntaggedUnknownOrNotCarried(t *testing.T) {
	t.Parallel()
	line := regexp.MustCompile(`CHECK \(<column> IN .* /\* enum fixture\.v1\.Kind \*/\)`).
		Find(readFile(t, "../../cmd/codegen/fixture/gen/fixture/v1/enums.sql"))
	if line == nil {
		t.Fatal("the fixture's enums.sql has no Kind CHECK")
	}
	const (
		enum    = "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1.Kind"
		carried = `sql: [{schema: test/store, gen: {go: {overrides: [{column: items.kind,` +
			` go_type: {import: telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1, type: Kind}}]}}}]`
		none = "sql: []"
	)
	generated := strings.Replace(string(line), "<column>", "kind", 1)
	for name, tc := range map[string]struct{ check, config, want string }{
		"as generated": {generated, carried, ""},
		"carried, in a list of schemas, as a path": {generated, "sql: [{schema: [a, test/store], gen: {go: {overrides:" +
			" [{column: items.kind, go_type: " + enum + "}]}}}]", ""},
		"before any query": {generated, none, ""},
		"stale": {strings.Replace(generated, ", 'two_words'", "", 1), none,
			"items.kind: CHECK lists [a], but fixture.v1.Kind stores [a two_words]: rebuild the table in a new migration"},
		"untagged": {strings.Replace(generated, " /* enum fixture.v1.Kind */", "", 1), none,
			"items.kind: CHECK (... IN ...) names no enum: copy it from the enums.sql beside the enum's Go types"},
		"mistagged": {strings.Replace(generated, "fixture.v1.Kind", "fixture.v1.Nope", 1), none,
			"items.kind: the tag names fixture.v1.Nope, which is no enum this test links"},
		"carried as text": {generated, "sql: [{schema: test/store}]",
			"items.kind: sqlc.yaml must override it to " + enum + ", so its rows carry fixture.v1.Kind"},
		"carried as an enum it does not hold": {"", carried,
			"items.kind: sqlc.yaml overrides it to " + enum + ", but its CHECK names no enum"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := templates.OpenMigrated(t, fstest.MapFS{"0001_baseline.sql": {Data: []byte(
				"CREATE TABLE items (key TEXT PRIMARY KEY, kind TEXT NOT NULL " + tc.check + ") STRICT;")}})
			if got := strings.Join(checkColumns(t, db, []byte(tc.config), "test/store"), "\n"); got != tc.want {
				t.Errorf("got  %s\nwant %s", got, tc.want)
			}
		})
	}
}

// A name tagged with its enum, as a trigger's body tags a name it compares with an enum column, is one the enum's
// generated Value stores; a stale or mistagged name fails, and so does a tag that tags no name.
func TestTaggedNamesFailWhenNotTheirEnums(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ where, want string }{
		"a stored name": {"kind = 'two_words' /* enum fixture.v1.Kind */", ""},
		"a stale name": {"kind = 'three' /* enum fixture.v1.Kind */",
			"items_gone: 'three' is no name fixture.v1.Kind stores [a two_words]"},
		"a mistagged name": {"kind = 'two_words' /* enum fixture.v1.Nope */",
			"items_gone: 'two_words': the tag names fixture.v1.Nope, which is no enum this test links"},
		"a tag on no name": {"kind = upper('two_words') /* enum fixture.v1.Kind */",
			"items_gone: an enum tag follows neither a CHECK's list nor a quoted name: tag the name itself"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := templates.OpenMigrated(t, fstest.MapFS{"0001_baseline.sql": {Data: []byte(
				"CREATE TABLE items (key TEXT PRIMARY KEY, kind TEXT NOT NULL) STRICT;\n" +
					"CREATE TABLE gone (kind TEXT NOT NULL) STRICT;\n" +
					"CREATE TRIGGER items_gone AFTER DELETE ON items BEGIN DELETE FROM gone WHERE " + tc.where + "; END;")}})
			if got := strings.Join(checkColumns(t, db, []byte("sql: []"), "test/store"), "\n"); got != tc.want {
				t.Errorf("got  %s\nwant %s", got, tc.want)
			}
		})
	}
}

// Every FTS5 table names tokenizer.Tokenizer, since tokenizer writes the text each index holds for it; a table with
// another tokenizer, or none, fails.
func TestFTS5TablesFailWithoutTheSearchtextTokenizer(t *testing.T) {
	t.Parallel()
	const want = "probe: an FTS5 table says tokenize = '" + tokenizer.Tokenizer + "', as tokenizer.IndexText " +
		"writes its text for"
	for name, tc := range map[string]struct{ options, want string }{
		"the tokenizer tokenizer": {", tokenize = '" + tokenizer.Tokenizer + "'", ""},
		"another tokenizer":       {", tokenize = 'porter'", want},
		"no tokenizer":            {"", want},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := templates.OpenMigrated(t, fstest.MapFS{"0001_baseline.sql": {Data: []byte(
				"CREATE VIRTUAL TABLE probe USING fts5 (text" + tc.options + ");")}})
			if got := strings.Join(checkColumns(t, db, []byte("sql: []"), "test/store"), "\n"); got != tc.want {
				t.Errorf("got  %s\nwant %s", got, tc.want)
			}
		})
	}
}
