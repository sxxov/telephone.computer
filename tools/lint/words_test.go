package lint

import (
	"slices"
	"testing"
)

func TestSplitWordsSplitsAtCaseUnderscoresAndDigits(t *testing.T) {
	t.Parallel()
	for name, want := range map[string][]string{
		"parseChatRoomID": {"parse", "chat", "room", "id"},
		"HTTPServer":      {"http", "server"},
		"chatIDs":         {"chat", "ids"},
		"URLsFor":         {"urls", "for"},
		"IDsAsked":        {"ids", "asked"},
		"ID":              {"id"},
		"sha256Sum":       {"sha", "256", "sum"},
		"Test_port":       {"test", "port"},
		"chatOf":          {"chat", "of"},
		"Of":              {"of"},
	} {
		if got := SplitWords(name); !slices.Equal(got, want) {
			t.Errorf("SplitWords(%q) = %q, want %q", name, got, want)
		}
	}
}
