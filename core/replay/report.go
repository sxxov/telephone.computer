package replay

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"telephone.computer/core/replay/layout"
)

// ReportFailuresKey is the report entry that counts the observations a recorder
// lost: a line it could not write, a tap call that panicked.
const ReportFailuresKey = "recorder failures"

// reportUnnamedTimeRule is the rule of a report entry that counts an integer the scrubber rebased only because its
// value read as a real time, in a field no name or path names a time (isTimeField). MoveTimes moves only the times a
// field names, so a replay would serve that one in the scrubbed years: the review refuses the recording until
// timePaths lists the field, and then approves it as it is.
const reportUnnamedTimeRule = "unnamed-time"

// reportUnnamedTextTimeRule is the rule of a report entry that counts a string of digits that read as a real time, in a
// field no name or path names a time (isUnnamedTimeString). The scrubber maps it as text, not rebasing a number by its
// value alone, which would only shift a phone number; so the recording holds keyed digits that no rule can move back,
// and the review refuses it even once timePaths names the field: the case is recorded again.
const reportUnnamedTextTimeRule = "unnamed-text-time"

// formatReportPath is where a report entry counts a value: its field's path, and for a Go map's value its key, so an
// attribute read as a time is told from its siblings, which share the path. Only a key the scrub keeps as a token is
// written, so the report holds nothing the recording does not.
func formatReportPath(f field) string {
	entries, isEntry := strings.CutSuffix(f.path, "{}")
	if !isEntry || validateRule(keepToken, f.name) != keepToken {
		return f.path
	}
	return entries + "{" + f.name + "}"
}

// ReadReport reads the recorder's report of the recording at path
// (layout.ReportPath): a count per entry, as the recorder wrote it. A missing report is an error that
// errors.Is fs.ErrNotExist.
func ReadReport(recording string) (map[string]int, error) {
	raw, err := os.ReadFile(layout.ReportPath(recording))
	if err != nil {
		return nil, err
	}
	var report map[string]int
	if err := json.Unmarshal(raw, &report); err != nil {
		return nil, fmt.Errorf("replay: the recorder report: %w", err)
	}
	return report, nil
}

// ReportFindings are the entries of a recorder's report that a reviewer reads
// beside the review's summary, each a count by field path. Values mapped or
// turned into filler are the scrubber working, and are left out.
type ReportFindings struct {
	Kept    map[string]int // strings kept verbatim: a token, a MIME type, an emoji
	Sizes   map[string]int // integers of a time's magnitude kept as a file's size
	Dropped map[string]int // values dropped: unknown fields, values past the depth bound
	// UnnamedTimes are integers rebased as times by their value alone (reportUnnamedTimeRule), in fields timePaths does
	// not list yet.
	UnnamedTimes map[string]int
	// TextTimes are strings of digits that read as real times, mapped as text in fields named for none
	// (reportUnnamedTextTimeRule).
	TextTimes map[string]int
	Failures  int // observations the recorder lost (ReportFailuresKey)
}

// String is the findings as a reviewer reads them beside the review's summary: each count by field, then the
// observations lost.
func (f ReportFindings) String() string {
	var out strings.Builder
	out.WriteString("recorder report:\n")
	writeReviewCounts(&out, "kept verbatim", f.Kept)
	writeReviewCounts(&out, "kept as a size", f.Sizes)
	writeReviewCounts(&out, "dropped", f.Dropped)
	writeReviewCounts(&out, "rebased as a time by its value alone, so a replay will not move it (list the field in timePaths)",
		f.UnnamedTimes)
	writeReviewCounts(&out, "mapped as text though it reads as a time, so a replay serves keyed digits (name the field "+
		"as a time and record the case again)", f.TextTimes)
	fmt.Fprintf(&out, "observations lost: %d\n", f.Failures)
	return out.String()
}

// ReviewReport selects from a recorder's report (Recorder.Report, plus
// ReportFailuresKey) the entries a reviewer must see.
func ReviewReport(report map[string]int) ReportFindings {
	findings := ReportFindings{
		Kept: map[string]int{}, Sizes: map[string]int{}, Dropped: map[string]int{}, UnnamedTimes: map[string]int{},
		TextTimes: map[string]int{}, Failures: report[ReportFailuresKey],
	}
	for entry, count := range report {
		rule, path, _ := strings.Cut(entry, " ")
		if rule == reportUnnamedTimeRule {
			// A field timePaths has named since the recording is one MoveTimes moves: the recording is right as it is.
			if !timePaths[path] {
				findings.UnnamedTimes[path] += count
			}
			continue
		}
		if rule == reportUnnamedTextTimeRule {
			findings.TextTimes[path] += count
			continue
		}
		switch treatment(rule) {
		case keepToken, keepMIME, keepEmoji:
			findings.Kept[path] += count
		case keepSize:
			findings.Sizes[path] += count
		case dropValue:
			findings.Dropped[path] += count
		case emojiFiller, mapJID, mapID, mapName, mapSecret, fillText, rebaseTime, zeroValue, nestedSync, sealedAgain, errorKind:
		}
	}
	return findings
}
