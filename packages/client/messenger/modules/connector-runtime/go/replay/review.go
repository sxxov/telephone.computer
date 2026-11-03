package replay

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
)

// Review is the diff summary a person reads before a recording is committed
// (RFC §9.2). It sorts every string value in the recording, the inline
// history included, into what the scrubber makes (filler, mapped JIDs, times
// on the scrubbed epoch) and what a person must judge: tokens kept verbatim,
// and everything else, listed in full. Against the committed recording it
// replaces, it counts the lines that changed.
type Review struct {
	SHA256      string
	Lines       int
	ByType      map[string]int
	Withheld    map[string]int
	Tokens      map[string]int
	Others      map[string]int
	Filler      int
	JIDs        int
	Times       int
	OffEpoch    []string
	Previous    map[string]int // by type, in the recording this one replaces
	Added       int
	Removed     int
	HasPrevious bool
}

// maxOthers bounds the strings listed in full; the rest are counted.
const maxOthers = 200

// ReviewRecording summarises a recording, and its change from previous when
// previous is not nil.
func ReviewRecording(recording, previous []byte) (Review, error) {
	sum := sha256.Sum256(recording)
	review := Review{SHA256: hex.EncodeToString(sum[:]), ByType: map[string]int{}, Withheld: map[string]int{},
		Tokens: map[string]int{}, Others: map[string]int{}}
	scrubber := NewScrubber(nil, Epoch)
	lines, err := splitLines(recording)
	if err != nil {
		return review, err
	}
	for _, raw := range lines {
		var line Line
		if err := json.Unmarshal(raw, &line); err != nil {
			return review, err
		}
		review.Lines++
		review.ByType[line.Kind+" "+line.Type]++
		if line.Kind == KindWithheld {
			review.Withheld[line.Type+" ("+line.Reason+")"]++
		}
		review.visit(scrubber, line.Value, "")
	}
	if previous != nil {
		review.compare(lines, previous)
	}
	return review, nil
}

func splitLines(recording []byte) ([][]byte, error) {
	scanner := bufio.NewScanner(bytes.NewReader(recording))
	scanner.Buffer(make([]byte, 64<<10), maxLine)
	var lines [][]byte
	for scanner.Scan() {
		lines = append(lines, append([]byte(nil), scanner.Bytes()...))
	}
	return lines, scanner.Err()
}

// visit sorts each string value under data; key is the field it sits in.
func (r *Review) visit(scrubber *Scrubber, data any, key string) {
	switch value := data.(type) {
	case map[string]any:
		for name, inner := range value {
			r.visit(scrubber, inner, name)
		}
	case []any:
		for _, inner := range value {
			r.visit(scrubber, inner, key)
		}
	case string:
		if key == "initialHistBootstrapInlinePayload" {
			if history, ok := expandInlineHistory(value); ok {
				r.visit(scrubber, history, "")
				return
			}
		}
		r.sortString(scrubber, key, value)
	}
}

func (r *Review) sortString(scrubber *Scrubber, key, value string) {
	switch {
	case looksLikeJID(value):
		r.JIDs++
	case rfc3339Time(value) || (isTimestampName(key) && isDigits(value)):
		r.Times++
		if isRealTime(value) {
			r.OffEpoch = append(r.OffEpoch, key+" "+value)
		}
	case isFillerShaped(scrubber, value):
		r.Filler++
	case validated(keepToken, value) == keepToken || validated(keepMIME, value) == keepMIME || validated(keepEmoji, value) == keepEmoji:
		r.Tokens[value]++
	default:
		r.Others[value]++
	}
}

// isRealTime reports a time, in RFC 3339 or as a Unix number in seconds,
// milliseconds or microseconds, that falls in the years real WhatsApp times
// do: one the scrub missed.
func isRealTime(value string) bool {
	at, err := time.Parse(time.RFC3339Nano, value)
	if n, ok := parseDecimal(value); err != nil && ok {
		switch {
		case n >= 1e14:
			at = time.UnixMicro(n)
		case n >= 1e11:
			at = time.UnixMilli(n)
		default:
			at = time.Unix(n, 0)
		}
	}
	return at.Year() >= firstRealYear && at.Year() <= lastRealYear
}

func rfc3339Time(value string) bool {
	_, err := time.Parse(time.RFC3339Nano, value)
	return err == nil && strings.Contains(value, "T")
}

// isFillerShaped reports text the scrubber's filler could have made: only
// script representatives, digits, the filler emoji, punctuation and spaces.
func isFillerShaped(scrubber *Scrubber, value string) bool {
	for _, r := range value {
		if !isASCIIDigit(r) && scrubber.filler(r) != r {
			return false
		}
	}
	return true
}

// expandInlineHistory decodes an inline history payload for review, so its
// content is read like the rest rather than as opaque base64.
func expandInlineHistory(encoded string) (any, bool) {
	blob, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, false
	}
	history, err := DecodeHistory(blob)
	if err != nil {
		return nil, false
	}
	asJSON, err := protojson.MarshalOptions{AllowPartial: true}.Marshal(history)
	if err != nil {
		return nil, false
	}
	data, err := parseJSON(asJSON)
	return data, err == nil
}

func (r *Review) compare(lines [][]byte, previous []byte) {
	r.HasPrevious, r.Previous = true, map[string]int{}
	before, err := splitLines(previous)
	if err != nil {
		return
	}
	seen := map[string]int{}
	for _, raw := range before {
		var line Line
		if json.Unmarshal(raw, &line) == nil {
			r.Previous[line.Kind+" "+line.Type]++
		}
		seen[string(withoutClock(raw))]++
	}
	for _, raw := range lines {
		key := string(withoutClock(raw))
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

// withoutClock is a line without its sequence number and time, so a line
// that only moved is not counted as changed.
func withoutClock(raw []byte) []byte {
	var line Line
	if json.Unmarshal(raw, &line) != nil {
		return raw
	}
	line.Seq, line.AtMS = 0, 0
	out, _ := json.Marshal(line)
	return out
}

// String is the summary as a person reads it.
func (r Review) String() string {
	var out strings.Builder
	fmt.Fprintf(&out, "recording sha256 %s, %d lines\n", r.SHA256, r.Lines)
	writeCounts(&out, "lines by kind and type", r.ByType)
	writeCounts(&out, "WITHHELD lines (not recorded; explain before committing)", r.Withheld)
	fmt.Fprintf(&out, "scrubbed values: %d filler text, %d mapped JIDs, %d times on the %d epoch\n", r.Filler, r.JIDs, r.Times, Epoch.Year())
	if len(r.OffEpoch) > 0 {
		fmt.Fprintf(&out, "TIMES OFF THE SCRUBBED EPOCH (a real date?): %s\n", strings.Join(r.OffEpoch, ", "))
	}
	writeCounts(&out, "token-shaped: kept structure, or a short masked value (check none is a real name or word)", r.Tokens)
	writeCounts(&out, "other strings: masked ids, names and secrets (check none reads as a real name, word or number)", limited(r.Others))
	if r.HasPrevious {
		fmt.Fprintf(&out, "against the committed recording: %d lines added, %d removed\n", r.Added, r.Removed)
		writeCounts(&out, "committed recording by kind and type", r.Previous)
	}
	return out.String()
}

func limited(values map[string]int) map[string]int {
	if len(values) <= maxOthers {
		return values
	}
	keys := sortedKeys(values)
	out := make(map[string]int, maxOthers+1)
	for _, key := range keys[:maxOthers] {
		out[key] = values[key]
	}
	out[fmt.Sprintf("... and %d more", len(keys)-maxOthers)] = 0
	return out
}

func writeCounts(out *strings.Builder, title string, counts map[string]int) {
	if len(counts) == 0 {
		return
	}
	fmt.Fprintf(out, "%s:\n", title)
	for _, key := range sortedKeys(counts) {
		fmt.Fprintf(out, "  %6d  %s\n", counts[key], key)
	}
}

func sortedKeys(counts map[string]int) []string {
	keys := make([]string, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// Stamp records that a person reviewed a recording's summary and approved
// these exact bytes for commit. It sits next to the recording, as
// <recording>.review.
type Stamp struct {
	SHA256   string `json:"sha256"`
	Reviewer string `json:"reviewer"`
	Reviewed string `json:"reviewed"`
}

// Approve stamps the recording at path as reviewed by reviewer. It refuses
// a recording with withheld lines or times off the scrubbed epoch.
func Approve(path, reviewer string, on time.Time) error {
	recording, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	review, err := ReviewRecording(recording, nil)
	if err != nil {
		return err
	}
	switch {
	case strings.TrimSpace(reviewer) == "":
		return errors.New("replay: a stamp names its reviewer")
	case len(review.Withheld) > 0 || len(review.OffEpoch) > 0:
		return errors.New("replay: the recording has withheld lines or real dates; fix them before approving")
	}
	stamp, err := json.MarshalIndent(Stamp{SHA256: review.SHA256, Reviewer: reviewer, Reviewed: on.UTC().Format(time.DateOnly)}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path+".review", append(stamp, '\n'), 0o644)
}

// CheckReviewed reports whether the recording at path carries a stamp for
// its exact bytes.
func CheckReviewed(path string) error {
	recording, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(path + ".review")
	if err != nil {
		return fmt.Errorf("replay: %s has no review stamp: run the review tool", path)
	}
	var stamp Stamp
	if err := json.Unmarshal(raw, &stamp); err != nil {
		return err
	}
	sum := sha256.Sum256(recording)
	if stamp.SHA256 != hex.EncodeToString(sum[:]) || stamp.Reviewer == "" {
		return fmt.Errorf("replay: %s changed since %s reviewed it", path, stamp.Reviewer)
	}
	return nil
}
