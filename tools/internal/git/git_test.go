package git_test

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/git"
)

func TestOutputCarriesGitsMessage(t *testing.T) {
	t.Parallel()
	_, err := git.Output(t.TempDir(), "rev-parse", "HEAD")
	if err == nil || !strings.Contains(err.Error(), "git rev-parse HEAD") || !strings.Contains(err.Error(), "not a git repository") {
		t.Fatalf("err = %v; want git's own message", err)
	}
}
