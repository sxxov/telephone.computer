package passes_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/passes"
)

// A -part flag names a task and the arguments its run adds; one with either missing is refused.
func TestParsePartFlag(t *testing.T) {
	got, err := passes.ParsePartFlag("packages-ios:features=-only-testing:ConversationTests,-only-testing:LinkingTests")
	if err != nil {
		t.Fatal(err)
	}
	if want := (passes.PartFlag{Name: "packages-ios:features", Args: []string{"-only-testing:ConversationTests",
		"-only-testing:LinkingTests"}}); got.Name != want.Name || !slices.Equal(got.Args, want.Args) {
		t.Errorf("parsed %+v; want %+v", got, want)
	}
	for _, value := range []string{"packages-ios:features", "=-only-testing:A", "packages-ios:features="} {
		if _, err := passes.ParsePartFlag(value); err == nil {
			t.Errorf("parsed %q; want it refused", value)
		}
	}
}
