package sqlcconfig_test

import (
	"reflect"
	"testing"

	"telephone.computer/tools/internal/sqlcconfig"
)

// Parse reads each entry's schema and queries, a path or a list of them, and its overrides, a Go type written either
// way sqlc takes it, through an alias as through the anchor it names.
func TestParseReadsEachEntry(t *testing.T) {
	t.Parallel()
	got, err := sqlcconfig.Parse([]byte(`version: "2"
sql:
  - engine: sqlite
    schema: shared/sqltx/schema.sql
    queries: shared/sqltx/queries.sql
  - engine: sqlite
    schema: [server/store/control, shared/sqltx/schema.sql]
    queries: server/store/control/queries.sql
    gen:
      go:
        overrides: &control
          - column: users.provider
            go_type: { import: telephone.computer/shared/gen/api/v1, type: Provider }
          - column: chat.archived
            go_type: bool
  - engine: sqlite
    schema: [server/store/control, shared/sqltx/schema.sql]
    queries: [server/authz/queries.sql, server/authz/more]
    gen:
      go:
        overrides: *control
`))
	control := map[string]string{"users.provider": "telephone.computer/shared/gen/api/v1.Provider", "chat.archived": "bool"}
	want := []sqlcconfig.Entry{
		{Schema: []string{"shared/sqltx/schema.sql"}, Queries: []string{"shared/sqltx/queries.sql"},
			Overrides: map[string]string{}},
		{Schema: []string{"server/store/control", "shared/sqltx/schema.sql"},
			Queries: []string{"server/store/control/queries.sql"}, Overrides: control},
		{Schema: []string{"server/store/control", "shared/sqltx/schema.sql"},
			Queries: []string{"server/authz/queries.sql", "server/authz/more"}, Overrides: control},
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("Parse = %+v, %v; want %+v", got, err, want)
	}
}

// A Go type written as a map needs both its import and its type, and a file that is no YAML fails.
func TestParseFailsAConfigItCannotRead(t *testing.T) {
	t.Parallel()
	for name, config := range map[string]string{
		"a Go type without its import": "sql:\n  - gen:\n      go:\n        overrides:\n          - column: a.b\n" +
			"            go_type: { type: Kind }\n",
		"no YAML": "sql: [\n",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got, err := sqlcconfig.Parse([]byte(config)); err == nil {
				t.Errorf("Parse = %+v; want it to fail", got)
			}
		})
	}
}
