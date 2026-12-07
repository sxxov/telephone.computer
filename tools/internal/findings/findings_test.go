package findings_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/findings"
)

// A repeat is the same rule's message at the same position; a different rule or message there is another finding.
func TestMergeDuplicates(t *testing.T) {
	t.Parallel()
	a := findings.Finding{Rule: "sizes", Pos: "a.go:1:1", Message: "m"}
	otherRule, otherMessage, otherPos := a, a, a
	otherRule.Rule, otherMessage.Message, otherPos.Pos = "catchall", "n", "a.go:2:1"
	got := findings.MergeDuplicates([]findings.Finding{a, otherRule, a, otherMessage, otherPos, otherRule})
	if want := []findings.Finding{a, otherRule, otherMessage, otherPos}; !slices.Equal(got, want) {
		t.Fatalf("MergeDuplicates = %v, want %v", got, want)
	}
}
