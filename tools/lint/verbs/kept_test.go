package verbs

import (
	"strings"
	"testing"

	"telephone.computer/tools/lint"
)

func TestHoldsMatchesTheWholeFilePath(t *testing.T) {
	t.Parallel()
	k, err := parseKept("chatOf core/bridge/ids.go # the owner's\n")
	if err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]bool{
		"core/bridge/ids.go":          true,
		"/repo/core/bridge/ids.go":    true,
		"core/bridge/myids.go":        false,
		"core/bridge/ids.go/other.go": false,
	} {
		if got := k.holds("chatOf", path); got != want {
			t.Errorf("holds(chatOf, %q) = %v, want %v", path, got, want)
		}
	}
}

func TestParseKeptRefusesALineWithoutItsFile(t *testing.T) {
	t.Parallel()
	if _, err := parseKept("chatOf\n"); err == nil || !strings.Contains(err.Error(), "want `<name> <file>`") {
		t.Errorf("parseKept(chatOf) = %v, want an error naming the line's form", err)
	}
}

func TestTheKeptNamesParse(t *testing.T) {
	t.Parallel()
	if _, err := parseKept(lint.Kept); err != nil {
		t.Fatal(err)
	}
}
