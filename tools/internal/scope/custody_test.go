package scope_test

import (
	"testing"

	"telephone.computer/tools/internal/scope"
)

// A custody file is one under a custody folder or a custody file itself, or one named for erasure anywhere; a folder
// is matched element by element.
func TestIsCustodyFile(t *testing.T) {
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
		{"lint.yml", true},
		{"tools/internal/scope/confine.go", true},
		{"tools/lint/opaque/opaque_test.go", true},
		{"tools/lint/golangci/testdata/go.mod", true},
		{"tools/internal/rules/rules.go", true},
		{"android/gradle/verification-metadata.xml", true},
		{"server/chats/forget.go", true},
		{"core/store/erase_test.go", true},
		{"core/store/Erase.sql", true},
		{"server/ingestion/x.go", false},
		{"core/bridge/intent.go", false},
		{"core/go.sum", false},
		{"tools/cmd/tickets/main.go", false},
		{"android/gradle/libs.versions.toml", false},
	} {
		if got := scope.IsCustodyFile(tc.file); got != tc.want {
			t.Errorf("IsCustodyFile(%q) = %v, want %v", tc.file, got, tc.want)
		}
	}
}
