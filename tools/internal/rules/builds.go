package rules

import (
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/workspace"
)

// MergeAcrossBuilds runs run in each of builds and merges what they find, a finding two builds share counted once; an
// error names the build it came from.
func MergeAcrossBuilds(builds []workspace.Build, run func(workspace.Build) ([]findings.Finding, error)) ([]findings.Finding, error) {
	var found []findings.Finding
	for _, build := range builds {
		built, err := run(build)
		if err != nil {
			return nil, build.Wrap(err)
		}
		found = findings.MergeDuplicates(append(found, built...))
	}
	return found, nil
}
