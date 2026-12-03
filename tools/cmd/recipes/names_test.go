package main

import (
	"slices"
	"strings"
	"testing"
)

// formatBackticks lets fixtures write code spans as 'x' inside Go strings.
func formatBackticks(s string) string { return strings.ReplaceAll(s, "'", "`") }

func TestExtractReadsCodeSpansAndLinksAsNames(t *testing.T) {
	text := formatBackticks("Use 'tools/x/main.go' and 'server/api#Chat.Remember', then 'mise run check:recipes --fast'.\n" +
		"Follow the 'add-test' recipe and [the team](../team.md#start), not [a site](https://x.y/z).\n" +
		"A heading is prose: 'notes/a.md#why'. A slash: 'core/store/' and a file 'mise.toml'.\n")
	want := []name{
		{kind: pathName, target: "tools/x/main.go", line: 1},
		{kind: symbolName, target: "server/api", symbol: "Chat.Remember", line: 1},
		{kind: taskName, target: "check:recipes", line: 1},
		{kind: recipeName, target: "add-test", line: 2},
		{kind: pathName, target: "team.md", line: 2},
		{kind: pathName, target: "notes/a.md", line: 3},
		{kind: pathName, target: "core/store", line: 3},
		{kind: pathName, target: "mise.toml", line: 3},
	}
	if got := extractNames(text, "notes"); !slices.Equal(got, want) {
		t.Errorf("extract:\n got %v\nwant %v", got, want)
	}
}

func TestExtractSkipsProseTemplatesCommandsAndFences(t *testing.T) {
	text := formatBackticks("'go vet', 'bun tc gate', 'r<T>', '.claude/skills/<name>/SKILL.md', '~/sdk/go', '/etc/hosts',\n" +
		"'@server/common/logger', 'mise', 'authz', 'https://x.y/z', 'add-test' without the word after it.\n" +
		"```\n'inside/a/fence.go'\n```\n")
	if got := extractNames(text, "."); len(got) != 0 {
		t.Errorf("extract found %v, want no names", got)
	}
}
