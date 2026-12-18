package replay

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"reflect"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"telephone.computer/core/replay/layout"
	"telephone.computer/shared/digest"
)

// Review is the diff summary a person reads before a recording is committed
// (RFC §9.2). Each line is decoded into its whatsmeow type and walked as the
// scrubber walked it; each value is checked against what its field's
// treatment writes. What no scrub can have written is an anomaly: a rune
// outside the filler's alphabet, a JID user outside the JID grammar, a
// verbatim value in a field not on the reviewed list, a real time, a
// non-zero float, a line holding more than its type, a gap in the line
// numbers (a line the recorder attempted and lost). Anomalies are listed in
// full, with no cap, and Approve refuses a recording that has any. What a
// person must still judge (values kept verbatim, mapped JIDs, masked names)
// is listed in full too.
type Review struct {
	Digest      string // the recording's digest (HashForReview), which its stamp holds
	Lines       int
	ByType      map[string]int
	Withheld    map[string]int
	Anomalies   []string
	Tokens      map[string]int // "path value", kept verbatim
	Names       map[string]int
	JIDs        map[string]int
	Text        int
	Masked      int
	Secrets     int
	Times       int
	Previous    map[string]int // by type, in the recording this one replaces
	Added       int
	Removed     int
	HasPrevious bool
}

// ReviewRecording summarises a recording, and its change from previous when
// previous is not nil.
func ReviewRecording(recording, previous []byte) (Review, error) {
	review := Review{ByType: map[string]int{}, Withheld: map[string]int{}}
	if !utf8.Valid(recording) {
		return review, errors.New("replay: the recording is not UTF-8, as the recorder writes one")
	}
	review.Digest = HashForReview(recording)
	lines, err := splitLines(recording)
	if err != nil {
		return review, err
	}
	checks := newAudit()
	walk := valueWalk{leaf: checks, book: sealedBook{}}
	next := 0 // the recorder numbers each line it attempts, from 0
	for i, raw := range lines {
		entry, err := readRecordingLine(raw)
		if err != nil {
			return review, fmt.Errorf("replay: line %d: %w", i+1, err)
		}
		review.Lines++
		if entry.Seq != next {
			checks.anomalies = append(checks.anomalies, fmt.Sprintf(
				"line %d: numbered %d, not %d: a line before it was lost, or the lines were moved", i+1, entry.Seq, next))
		}
		next = entry.Seq + 1
		review.ByType[entry.Kind+" "+entry.Type]++
		if entry.Kind == KindWithheld {
			review.Withheld[entry.Type+" ("+entry.Reason+")"]++
		}
		walk.walkValue(entry.Decoded)
		if !isCanonical(raw, entry) {
			checks.anomalies = append(checks.anomalies, fmt.Sprintf(
				"line %d: holds more than its type, or not in the recorder's encoding", i+1))
		}
	}
	review.Anomalies, review.Tokens, review.Names, review.JIDs = checks.anomalies, checks.tokens, checks.names, checks.jids
	review.Text, review.Masked, review.Secrets, review.Times = checks.text, checks.masked, checks.secrets, checks.times
	if previous != nil {
		review.compare(lines, previous)
	}
	return review, nil
}

// isCanonical reports whether a line is exactly what the recorder writes for
// the value it decodes to, so nothing in it escaped the walk: a field its
// type does not have, a value a decoder ignores.
func isCanonical(raw []byte, entry RecordingEntry) bool {
	line := entry.RecordingLine
	if entry.Decoded != nil {
		encoded, err := encode(reflect.ValueOf(entry.Decoded))
		if err != nil {
			return false
		}
		line.Value = encoded
	}
	again, err := marshalRecordingLine(line)
	return err == nil && bytes.Equal(bytes.TrimSuffix(again, []byte("\n")), raw)
}

// splitLines copies out a recording's lines, as visitRecordingLines reads them.
func splitLines(recording []byte) ([][]byte, error) {
	var lines [][]byte
	err := visitRecordingLines(bytes.NewReader(recording), func(_ int, raw []byte) error {
		lines = append(lines, append([]byte(nil), raw...))
		return nil
	})
	return lines, err
}

func (r *Review) compare(lines [][]byte, previous []byte) {
	r.HasPrevious, r.Previous = true, map[string]int{}
	before, err := splitLines(previous)
	if err != nil {
		return
	}
	seen := map[string]int{}
	for _, raw := range before {
		var line RecordingLine
		if json.Unmarshal(raw, &line) == nil {
			r.Previous[line.Kind+" "+line.Type]++
		}
		seen[string(stripClock(raw))]++
	}
	for _, raw := range lines {
		key := string(stripClock(raw))
		if seen[key] > 0 {
			seen[key]--
			continue
		}
		r.Added++
	}
	for _, left := range seen {
		r.Removed += left
	}
}

// stripClock returns a line without its sequence number and time, so a line
// that only moved is not counted as changed.
func stripClock(raw []byte) []byte {
	var line RecordingLine
	if json.Unmarshal(raw, &line) != nil {
		return raw
	}
	line.Seq, line.AtMS = 0, 0
	out, err := json.Marshal(line)
	if err != nil {
		return raw
	}
	return out
}

func (r Review) String() string {
	var out strings.Builder
	fmt.Fprintf(&out, "recording digest %s, %d lines\n", r.Digest, r.Lines)
	writeReviewCounts(&out, "lines by kind and type", r.ByType)
	writeReviewCounts(&out, "WITHHELD lines (not recorded; explain before committing)", r.Withheld)
	if len(r.Anomalies) > 0 {
		fmt.Fprintf(&out, "ANOMALIES: %d values no scrub writes; fix the scrubber and record again (approval refuses):\n", len(r.Anomalies))
		for _, anomaly := range r.Anomalies {
			fmt.Fprintf(&out, "  %s\n", anomaly)
		}
	}
	fmt.Fprintf(&out, "scrubbed values: %d filler text, %d masked ids and secrets, %d keyed bytes, %d times on the %d epoch\n",
		r.Text, r.Masked, r.Secrets, r.Times, Epoch.Year())
	writeReviewCounts(&out, "kept verbatim, by field (all on the reviewed list; check none is a real name, word or number)", r.Tokens)
	writeReviewCounts(&out, "mapped JIDs (check none is a real number)", r.JIDs)
	writeReviewCounts(&out, "masked names (letters drawn by key; check none is a real name)", r.Names)
	if r.HasPrevious {
		fmt.Fprintf(&out, "against the committed recording: %d lines added, %d removed\n", r.Added, r.Removed)
		writeReviewCounts(&out, "committed recording by kind and type", r.Previous)
	}
	return out.String()
}

// writeReviewCounts writes counts under title, a line per key in order, or nothing when there are none: the one writer
// of the review's counts and the recorder report's.
func writeReviewCounts(out *strings.Builder, title string, counts map[string]int) {
	if len(counts) == 0 {
		return
	}
	fmt.Fprintf(out, "%s:\n", title)
	for _, key := range slices.Sorted(maps.Keys(counts)) {
		fmt.Fprintf(out, "  %6d  %s\n", counts[key], key)
	}
}

// HashForReview returns the digest a stamp holds of a file's exact bytes: shared/digest's, of UTF-8 text, as every
// recording and golden is, under the domain stamps have always used, and of any other bytes, such as a database's, in
// hex under a domain of their own. The digest reads a string's invalid UTF-8 as U+FFFD, so such bytes are never hashed
// as text, where two files that differ there would share a stamp; the two domains keep a text and other bytes apart.
func HashForReview(file []byte) string {
	if utf8.Valid(file) {
		return digest.Sum(digest.ReviewedText, string(file))
	}
	return digest.SumBytes(digest.ReviewedBytes, file)
}

// ReviewStamp records that a person reviewed a recording's summary and approved
// these exact bytes for commit. It sits next to the recording, as
// <recording>.review.
type ReviewStamp struct {
	Digest   string `json:"digest"` // HashForReview of the recording
	Reviewer string `json:"reviewer"`
	Reviewed string `json:"reviewed"`
}

// ReviewApprover is the one reviewer whose stamp lets a recording be committed:
// the security engineer, who owns the scrubber's guarantees. Adding another
// is a change the security engineer reviews.
const ReviewApprover = "security-engineer"

// ApproveReview stamps the recording at path as reviewed by reviewer, who must be
// the ReviewApprover. It refuses a recording with withheld lines or any anomaly,
// and one whose report (layout.ReportPath) is missing, does not count lost
// observations, or counts any: an observation lost at the recording's end
// leaves no gap in the line numbers, and the report is its one trace.
func ApproveReview(path, reviewer string) error {
	recording, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	review, err := ReviewRecording(recording, nil)
	if err != nil {
		return err
	}
	switch {
	case reviewer != ReviewApprover:
		return fmt.Errorf("replay: only %s approves a recording, not %q", ReviewApprover, reviewer)
	case len(review.Withheld) > 0 || len(review.Anomalies) > 0:
		return fmt.Errorf("replay: the recording has %d withheld line types and %d anomalies; fix them before approving",
			len(review.Withheld), len(review.Anomalies))
	}
	if err := checkReport(path); err != nil {
		return err
	}
	return writeStamp(path, review.Digest, reviewer)
}

// ApproveReviewOutput stamps a file of output made from reviewed recordings, such as a replay's golden or an upgrade
// fixture's database, as reviewed by reviewer, who must be the ReviewApprover: the stamp CheckReview reads, for the
// file's exact bytes. It refuses what ReviewOutput cannot show, and a database with an anomaly.
func ApproveReviewOutput(path, reviewer string) error {
	if reviewer != ReviewApprover {
		return fmt.Errorf("replay: only %s approves output made from a recording, not %q", ReviewApprover, reviewer)
	}
	_, sum, anomalies, err := reviewOutput(path)
	if err != nil {
		return err
	}
	if anomalies > 0 {
		return fmt.Errorf("replay: the database has %d anomalies; fix them before approving", anomalies)
	}
	return writeStamp(path, sum, reviewer)
}

// ReviewOutput returns what a person reads of a file of output made from reviewed recordings before approving it. Nothing
// decodes such a file to summarise it as a recording is, so a SQLite database (by its header, whatever its name) is
// shown as ReviewDatabase reads it, every row, and any other file whole, which must be UTF-8 text: other bytes nothing
// shows, and approval refuses.
func ReviewOutput(path string) (string, error) {
	shown, _, _, err := reviewOutput(path)
	return shown, err
}

// reviewOutput is ReviewOutput's reading of the output at path, with the digest its stamp holds and the count of
// anomalies that refuse its approval.
func reviewOutput(path string) (shown, sum string, anomalies int, err error) {
	output, err := os.ReadFile(path)
	switch {
	case err != nil:
		return "", "", 0, err
	case isDatabase(output):
		review, err := ReviewDatabase(path)
		return review.String(), review.Digest, len(review.Anomalies), err
	case !utf8.Valid(output):
		return "", "", 0, errors.New("replay: neither UTF-8 text nor a SQLite database, so nothing shows it for review")
	}
	return string(output), HashForReview(output), 0, nil
}

// writeStamp writes the stamp of the file at path, whose digest is sum, beside it, dated today in UTC.
func writeStamp(path, sum, reviewer string) error {
	stamp, err := encodeStamp(ReviewStamp{Digest: sum, Reviewer: reviewer, Reviewed: time.Now().UTC().Format(time.DateOnly)})
	if err != nil {
		return err
	}
	return os.WriteFile(path+layout.StampSuffix, stamp, 0o644)
}

// encodeStamp is a stamp's file as the review tool writes it: the Stamp, indented, and a newline.
func encodeStamp(stamp ReviewStamp) ([]byte, error) {
	encoded, err := json.MarshalIndent(stamp, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(encoded, '\n'), nil
}

// checkReport refuses the recording at path if its recorder report is missing
// (the run never closed), does not count lost observations, or counts any, or
// counts an integer rebased as a time in a field timePaths does not list, or
// a time a stanza's attribute held that the scrubber mapped as text.
func checkReport(path string) error {
	report, err := ReadReport(path)
	if errors.Is(err, fs.ErrNotExist) {
		return errors.New("replay: no recorder report beside the recording; approve only a run that closed")
	} else if err != nil {
		return err
	}
	switch lost, counted := report[ReportFailuresKey]; {
	case !counted:
		return errors.New("replay: the recorder report does not count lost observations")
	case lost != 0:
		return fmt.Errorf("replay: the recorder lost %d observations; record the case again", lost)
	}
	findings := ReviewReport(report)
	if unnamed := findings.UnnamedTimes; len(unnamed) > 0 {
		return fmt.Errorf("replay: the scrubber rebased integers in %s as times by their value alone; list each field "+
			"in timePaths, so a replay moves it, and review the recording again",
			strings.Join(slices.Sorted(maps.Keys(unnamed)), ", "))
	}
	if texts := findings.TextTimes; len(texts) > 0 {
		return fmt.Errorf("replay: the scrubber mapped attributes %s as text though they read as times; name each "+
			"attribute's key a time (isTimestampName) if the protocol sends one there, else record the case again "+
			"without those digits", strings.Join(slices.Sorted(maps.Keys(texts)), ", "))
	}
	return nil
}

// readStamp reads the stamp of the file at path, beside it: exactly the bytes the review tool writes for the Stamp it
// decodes to (encodeStamp), so a stamp's file holds nothing the tool did not write: no other field, no key twice
// (whose decoder keeps the last), nothing after it.
func readStamp(path string) (ReviewStamp, error) {
	raw, err := os.ReadFile(path + layout.StampSuffix)
	if err != nil {
		return ReviewStamp{}, err
	}
	var stamp ReviewStamp
	if err := json.Unmarshal(raw, &stamp); err != nil {
		return ReviewStamp{}, fmt.Errorf("replay: %s is no stamp: %w", path+layout.StampSuffix, err)
	}
	written, err := encodeStamp(stamp)
	if err != nil {
		return ReviewStamp{}, err
	}
	if !bytes.Equal(raw, written) {
		return ReviewStamp{}, fmt.Errorf("replay: %s is not a stamp as the review tool writes one", path+layout.StampSuffix)
	}
	return stamp, nil
}

// CheckReview reports whether the file at path, a recording or output made from one (ApproveReviewOutput), a database
// among them, carries the Approver's dated stamp for its exact bytes. It reads only bytes, never a database's rows.
func CheckReview(path string) error {
	recording, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	stamp, err := readStamp(path)
	if errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("replay: %s has no review stamp: run the review tool", path)
	} else if err != nil {
		return err
	}
	sum := HashForReview(recording)
	if _, err := time.Parse(time.DateOnly, stamp.Reviewed); stamp.Reviewer != ReviewApprover || err != nil {
		return fmt.Errorf("replay: %s is stamped by %q on %q, not by %s on a date", path, stamp.Reviewer, stamp.Reviewed, ReviewApprover)
	}
	if stamp.Digest != sum {
		return fmt.Errorf("replay: %s changed since %s reviewed it", path, stamp.Reviewer)
	}
	return nil
}
