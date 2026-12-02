package verbs

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Each query sqlc.yaml lists, in a file or a folder, is judged by its name, keyed to its file and name; a kept name
// passes in its file alone.
func TestCheckQueriesJudgesEachQueryName(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"sqlc.yaml": "version: \"2\"\nsql:\n  - queries: core/store/queries.sql\n  - queries: [server/store]\n",
		"core/store/queries.sql": "-- name: ListChats :many\nSELECT 1;\n\n-- name: Funding :one\nSELECT 1;\n\n" +
			"-- name: IsMember :one\nSELECT 1;\n\n-- name: GetChat :one\nSELECT 1;\n",
		"server/store/a.sql": "-- name: Extant :one\nSELECT 1;\n-- name: Kept :exec\nSELECT 1;\n",
		"server/store/b.txt": "-- name: Ignored :one\n",
	})
	r, err := parseRule(lint.LexiconText,
		scope.Rule{Keep: []scope.Kept{{Name: "Kept", Path: "server/store/a.sql", Why: "the owner's"}}})
	if err != nil {
		t.Fatal(err)
	}
	found, err := r.checkQueries(root)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, finding := range found {
		got = append(got, finding.Pos+" "+finding.Key.String())
	}
	want := []string{
		"core/store/queries.sql:4 verbs core/store/queries.sql#Funding",
		"core/store/queries.sql:10 verbs core/store/queries.sql#GetChat",
		"server/store/a.sql:1 verbs server/store/a.sql#Extant",
	}
	if !slices.Equal(got, want) {
		t.Errorf("findings %q, want %q", got, want)
	}
	if !slices.ContainsFunc(found, func(f baselines.Finding) bool {
		return f.Message == "query GetChat begins with "+
			`"get", which names no action: begin with the verb that says what it does`
	}) {
		t.Errorf("no finding says GetChat's verb is vague: %v", found)
	}
}
