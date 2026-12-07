package rules_test

import (
	"errors"
	"slices"
	"testing"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/workspace"
)

// MergeAcrossBuilds runs each build in turn, counts a finding two builds share once, and names the build that failed.
func TestMergeAcrossBuilds(t *testing.T) {
	t.Parallel()
	builds := []workspace.Build{{Name: "host"}, {Name: "server"}}
	shared, linux := findings.Finding{Rule: "files", Pos: "server/server.go:1:1"}, findings.Finding{Rule: "files", Pos: "server/drop_linux.go:1:1"}
	got, err := rules.MergeAcrossBuilds(builds, func(build workspace.Build) ([]findings.Finding, error) {
		if build.Name == "server" {
			return []findings.Finding{shared, linux}, nil
		}
		return []findings.Finding{shared}, nil
	})
	if want := []findings.Finding{shared, linux}; err != nil || !slices.Equal(got, want) {
		t.Fatalf("MergeAcrossBuilds = %v, %v; want %v", got, err, want)
	}
	_, err = rules.MergeAcrossBuilds(builds, func(build workspace.Build) ([]findings.Finding, error) {
		return nil, errors.New("no")
	})
	if err == nil || err.Error() != "the host build: no" {
		t.Errorf("MergeAcrossBuilds's error = %v, want the host build's", err)
	}
}
