package sqlcconfig

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

func TestListQueryFilesReadsAFileOrAFoldersSQL(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"core/store/queries.sql": "", "server/authz/a.sql": "", "server/authz/b.sql": "", "server/authz/c.txt": "",
	})
	for queries, want := range map[string][]string{
		"core/store/queries.sql": {"core/store/queries.sql"},
		"server/authz":           {"server/authz/a.sql", "server/authz/b.sql"},
	} {
		got, err := ListQueryFiles(root, queries)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("ListQueryFiles(%q) = %q, %v; want %q", queries, got, err, want)
		}
	}
	if _, err := ListQueryFiles(root, "server/missing.sql"); err == nil {
		t.Error("ListQueryFiles of a missing path returned no error")
	}
}

func TestQueryHeaderNamesTheQuery(t *testing.T) {
	t.Parallel()
	text := "-- name: ListChats :many\nSELECT 1;\n--name:  Pin :exec\n-- name: broken\n"
	var got []string
	for _, match := range QueryHeader.FindAllStringSubmatch(text, -1) {
		got = append(got, match[1])
	}
	if want := []string{"ListChats", "Pin"}; !slices.Equal(got, want) {
		t.Errorf("headers %q, want %q", got, want)
	}
}
