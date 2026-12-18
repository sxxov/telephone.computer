// Package layout names where recordings and what sits beside them are, so the code that writes and reviews them
// (core/replay and its review command) and the harness that finds them for tests (core/harness/recordings) spell each
// name once. Those two may not import each other: core/replay's own tests import recordings, and only tests import a
// harness.
//
// A network's seed case sits at core/networks/<network>/testdata/<case>/recording.jsonl (RFC §9.1), the security
// engineer's stamp beside it at recording.jsonl.review, and the recorder's report, never committed, at
// recording.report.json beside the recording it counts. Output made from a recording, a golden or a database, is
// stamped the same way, whatever its name.
package layout

import "strings"

const (
	Networks = "networks"
	// Testdata is the folder under a network's that holds its seed cases, a folder per case.
	Testdata = "testdata"
	// Extension is a recording's: one JSON object per line.
	Extension = ".jsonl"
	CaseFile  = "recording" + Extension
	// StampSuffix is what a stamp's path appends to the path of the file it covers.
	StampSuffix = ".review"
)

const reportExtension = ".report.json"

// IsReport reports whether path is a recorder's report (ReportPath), which no stamp covers, as it is never committed.
func IsReport(path string) bool {
	return strings.HasSuffix(path, reportExtension)
}

// ReportPath is where the recorder's report of the recording at path sits: beside it, <start>.report.json for
// <start>.jsonl.
func ReportPath(recording string) string {
	return strings.TrimSuffix(recording, Extension) + reportExtension
}
