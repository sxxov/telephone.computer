package scope_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
)

// A custody file is one under a custody folder or a custody file itself, or one named for erasure anywhere; a folder
// is matched element by element.
func TestCustodyFile(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		file string
		want bool
	}{
		{"server/ingest/pipeline.go", true},
		{"server/llm/gen/llm.pb.go", true},
		{"core/doorbell/doorbell.go", true},
		{"server/identity/signin_test.go", true},
		{"core/replay/scrub_text.go", true},
		{"tools/internal/given/calls.go", true},
		{"mise.lock", true},
		{"android/gradle/verification-metadata.xml", true},
		{"server/chats/forget.go", true},
		{"core/store/erase_test.go", true},
		{"core/store/Erase.sql", true},
		{"server/ingestion/x.go", false},
		{"core/bridge/intent.go", false},
		{"core/go.sum", false},
		{"tools/tickets/main.go", false},
		{"android/gradle/libs.versions.toml", false},
	} {
		if got := scope.CustodyFile(tc.file); got != tc.want {
			t.Errorf("CustodyFile(%q) = %v, want %v", tc.file, got, tc.want)
		}
	}
}

// Every path Custody lists is in the repository, so a move or a rename cannot drop it from review unseen. It stats
// paths under the repository's root, which only the gate's uncached run rechecks.
func TestCustodyNamesPathsThatExist(t *testing.T) {
	t.Parallel()
	root := fixture.FindRepositoryRoot(t)
	for _, p := range scope.Custody {
		info, err := os.Stat(filepath.Join(root, filepath.FromSlash(strings.TrimSuffix(p, "/"))))
		if err != nil {
			t.Errorf("Custody lists %s: %v", p, err)
			continue
		}
		if info.IsDir() != strings.HasSuffix(p, "/") {
			t.Errorf("Custody lists %s, but a folder ends in / and a file does not", p)
		}
	}
}
