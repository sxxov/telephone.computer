package flyctl_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/flyctl"
	"telephone.computer/tools/internal/git"
)

// A release and a rehearsal of one commit build it from server/fly.toml, and tag their images apart: the release with
// the commit's label, the rehearsal with drill- before it, so neither overwrites the other's.
func TestAReleaseAndARehearsalOfOneCommitTagTheirImagesApart(t *testing.T) {
	t.Parallel()
	commit := git.Commit{Hash: "145de686a4645b2e3f0c7d1e9a8b6c5d4e3f2a1b"}
	label := git.FormatCommitLabel(commit.Hash)
	for _, tc := range []struct {
		name      string
		got, want []string
	}{
		{"show", flyctl.BuildShow(), []string{"config", "show", "--local", "--config", "server/fly.toml"}},
		{"release", flyctl.BuildRelease(commit), []string{
			"deploy", "--config", "server/fly.toml", "--remote-only", "--ha=false", "--image-label", label,
		}},
		{"rehearsal", flyctl.BuildRehearsal(commit), []string{
			"deploy", "--config", "server/fly.toml", "--build-only", "--push", "--remote-only", "--image-label",
			"drill-" + label,
		}},
	} {
		if !slices.Equal(tc.got, tc.want) {
			t.Errorf("%s: fly %q; want fly %q", tc.name, tc.got, tc.want)
		}
	}
	if got, want := flyctl.FormatImage("app", flyctl.FormatDrillTag(commit)), "registry.fly.io/app:drill-"+label; got != want {
		t.Errorf("FormatImage = %q; want %q", got, want)
	}
	if flyctl.FormatDrillTag(commit) == flyctl.FormatReleaseTag(commit) {
		t.Errorf("a rehearsal's tag is the release's, %q", flyctl.FormatReleaseTag(commit))
	}
}
