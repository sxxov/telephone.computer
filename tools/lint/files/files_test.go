package files

import (
	"slices"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
)

// Each name that misses its file's words is reported, and each exemption passes while its near miss does not: a
// method through its receiver, an enum through the type its file declares, a constructor through its result, a method
// an interface named, a helper only its file uses, and a command's file named for it.
func TestFiles(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), Analyzer, "chat", "tickets")
}

func TestSplitFileNameLeavesOutThePackageMainAndABuildConstraint(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		base, pkg   string
		constrained bool
		want        []string
	}{
		{"room_id.go", "chat", false, []string{"room", "id"}},
		{"chat_ids.go", "chat", false, []string{"ids"}},
		{"chat.go", "chat", false, nil},
		{"main.go", "tickets", false, nil},
		{"load_linux.go", "quiet", false, []string{"load"}},
		{"load_other.go", "quiet", true, []string{"load"}},
		{"load_other.go", "quiet", false, []string{"load", "other"}},
		{"room_id_linux_arm64.go", "chat", false, []string{"room", "id"}},
		{"harden_linux.go", "harden", false, nil},
		{"linux.go", "chat", false, []string{"linux"}},
		{"sendQueue_test.go", "chat", false, []string{"send", "queue", "test"}},
	} {
		if got := splitFileName(c.base, c.pkg, c.constrained); !slices.Equal(got, c.want) {
			t.Errorf("splitFileName(%q, %q) = %q, want %q", c.base, c.pkg, got, c.want)
		}
	}
}
