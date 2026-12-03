package scope_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
)

// Each .patch file under the patches folder is carried, named from the folder, so its folder is its module's path:
// one segment, several, or a major version's. Other files there are not patches; no folder carries none.
func TestCarriedPatchesAreNamedByTheirModulesPath(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	if patches, err := scope.ListCarriedPatches(root); err != nil || len(patches) != 0 {
		t.Fatalf("no folder: %v, %v; want none", patches, err)
	}
	fixture.Write(t, root, map[string]string{
		scope.Patches + "/go.mau.fi/whatsmeow/0001-lid.patch":           "",
		scope.Patches + "/maunium.net/go/mautrix/0001-read-up-to.patch": "",
		scope.Patches + "/maunium.net/go/mautrix/0001-read-up-to.md":    "",
		scope.Patches + "/example.com/mod/v2/0001-major.patch":          "",
	})
	want := []string{
		"example.com/mod/v2/0001-major.patch",
		"go.mau.fi/whatsmeow/0001-lid.patch",
		"maunium.net/go/mautrix/0001-read-up-to.patch",
	}
	if patches, err := scope.ListCarriedPatches(root); err != nil || !slices.Equal(patches, want) {
		t.Fatalf("ListCarriedPatches = %v, %v; want %v", patches, err, want)
	}
}
