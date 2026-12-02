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
	Kept     map[string]int // strings kept verbatim: a token, a MIME type, an emoji
	Sizes    map[string]int // integers of a time's magnitude kept as a file's size
	Dropped  map[string]int // values dropped: unknown fields, values past the depth bound
	Failures int            // observations the recorder lost (ReportFailuresKey)
}

// String is the findings as a reviewer reads them beside the review's summary: each count by field, then the
// observations lost.
func (f ReportFindings) String() string {
	var out strings.Builder
	out.WriteString("recorder report:\n")
	writeReviewCounts(&out, "kept verbatim", f.Kept)
	writeReviewCounts(&out, "kept as a size", f.Sizes)
	writeReviewCounts(&out, "dropped", f.Dropped)
	fmt.Fprintf(&out, "observations lost: %d\n", f.Failures)
	return out.String()
}

// ReviewReport selects from a recorder's report (Recorder.Report, plus
// ReportFailuresKey) the entries a reviewer must see.
func ReviewReport(report map[string]int) ReportFindings {
	findings := ReportFindings{
		Kept: map[string]int{}, Sizes: map[string]int{}, Dropped: map[string]int{}, Failures: report[ReportFailuresKey],
	}
	for entry, count := range report {
		rule, path, _ := strings.Cut(entry, " ")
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
