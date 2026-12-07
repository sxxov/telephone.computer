// Package findings is what every check of ours reports: a rule's message at a position. A check fails on any finding
// it makes, since no list of old findings is kept to pass them: a rule lands with every finding it reports fixed.
package findings

// Finding is one finding of a check.
type Finding struct {
	Rule string
	// Pos is file:line or file:line:column, the file slash-separated and relative to the root the check ran in.
	Pos     string
	Message string
}

func (f Finding) String() string { return f.Pos + ": " + f.Message + " (" + f.Rule + ")" }

// MergeDuplicates returns found in its order without repeats: a finding is one rule's message at one position, however
// many loads of its file report it, such as a package and its test variant, or two builds.
func MergeDuplicates(found []Finding) []Finding {
	seen := map[Finding]bool{}
	var unique []Finding
	for _, finding := range found {
		if !seen[finding] {
			seen[finding] = true
			unique = append(unique, finding)
		}
	}
	return unique
}
