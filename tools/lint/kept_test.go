package lint

import (
	"strings"
	"testing"
)

func TestHoldsMatchesTheWholeFilePath(t *testing.T) {
	t.Parallel()
	k, err := ParseKept("chatOf core/bridge/ids.go # the owner's\n")
	if err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]bool{
		"core/bridge/ids.go":          true,
		"/repo/core/bridge/ids.go":    true,
		"core/bridge/myids.go":        false,
		"core/bridge/ids.go/other.go": false,
	} {
		if got := k.Holds("chatOf", path); got != want {
			t.Errorf("Holds(chatOf, %q) = %v, want %v", path, got, want)
		}
	}
}

func TestParseKeptRefusesALineWithoutItsFile(t *testing.T) {
	t.Parallel()
	if _, err := ParseKept("chatOf\n"); err == nil || !strings.Contains(err.Error(), "want `<name> <file>`") {
		t.Errorf("ParseKept(chatOf) = %v, want an error naming the line's form", err)
	}
}

func TestTheKeptNamesParse(t *testing.T) {
	t.Parallel()
	if _, err := ParseKept(KeptText); err != nil {
		t.Fatal(err)
	}
}
