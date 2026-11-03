package replay

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// Nothing recorded is committed unreviewed: every recording under testdata
// carries a stamp for its exact bytes, so a recording changed after its
// review, or never reviewed, fails here.
func TestEveryCommittedRecordingIsReviewed(t *testing.T) {
	t.Parallel()
	eachCase(t, func(t *testing.T, path string) {
		if err := CheckReviewed(path); err != nil {
			t.Error(err)
		}
	})
}

// rewrite changes typed values in a recording, line by line, and writes each
// line back as the recorder would: a leak a scrubber bug could leave.
func rewrite(t *testing.T, recording []byte, change func(value any)) []byte {
	t.Helper()
	entries, err := ReadRecording(bytes.NewReader(recording))
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	for _, entry := range entries {
		line := entry.Line
		if entry.Decoded != nil {
			change(entry.Decoded)
			if line.Value, err = encode(reflect.ValueOf(entry.Decoded)); err != nil {
				t.Fatal(err)
			}
		}
		raw, err := marshalLine(line)
		if err != nil {
			t.Fatal(err)
		}
		out.Write(raw)
	}
	return out.Bytes()
}

// The review finds nothing in a recorded case, as recorded or recorded
// again, and lists what a person must still judge: values kept verbatim,
// mapped JIDs, masked names.
func TestTheReviewOfEachRecordedCaseHasNoAnomaly(t *testing.T) {
	t.Parallel()
	eachCase(t, func(t *testing.T, path string) {
		raw, entries := readCase(t, path)
		for _, recording := range [][]byte{raw, recordAgain(t, entries, testKey)} {
			clean, err := ReviewRecording(recording, nil)
			if err != nil {
				t.Fatal(err)
			}
			if clean.Lines != len(entries) || len(clean.Withheld) != 0 || len(clean.Anomalies) != 0 || len(clean.JIDs) == 0 || clean.Times == 0 {
				t.Errorf("summary:\n%s", clean)
			}
		}
	})
	raw, _ := recordedCase(t, "app-sends")
	sends, err := ReviewRecording(raw, nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ = recordedCase(t, "pairing-history")
	history, err := ReviewRecording(raw, nil)
	if err != nil {
		t.Fatal(err)
	}
	if sends.Tokens["WAWebProtobufsE2E.ImageMessage.mimetype image/jpeg"] == 0 || sends.Text == 0 || history.Text == 0 || history.Secrets == 0 {
		t.Errorf("summaries:\n%s\n%s", sends, history)
	}
}

// leakable is a recording that holds every kind of value a scrubber bug
// could leave: the history case's messages and the sends, recorded again
// as one.
func leakable(t *testing.T) []byte {
	t.Helper()
	_, history := recordedCase(t, "pairing-history")
	_, sends := recordedCase(t, "app-sends")
	return recordAgain(t, append(history, sends...), testKey)
}

// Each value a scrub cannot have written is an anomaly, listed in full: a
// sentence in a text field, symbols that spell in a name, a real time as a
// time or as a number, a JID user outside the grammar, an emoji field
// holding letters, a line not in the recorder's encoding. A real name in a
// name field is not an anomaly (a mask draws letters too), so it is listed
// for a person to judge. Approve refuses the recording.
func TestTheReviewFlagsEveryValueNoScrubWrites(t *testing.T) {
	t.Parallel()
	recording := leakable(t)
	real := time.Date(2026, 11, 3, 9, 30, 10, 0, time.UTC)
	leaked := rewrite(t, recording, func(value any) {
		switch value := value.(type) {
		case *SendResult:
			text := value.Message.GetExtendedTextMessage()
			switch {
			case text != nil && text.GetContextInfo().GetStanzaID() == "":
				text.Text = proto.String("Hello Alice, see you at 8")
				value.Response.Timestamp = real
			case value.Message.GetImageMessage() != nil:
				value.To = types.JID{User: "Alice Tan", Server: types.DefaultUserServer}
			case value.Message.GetVideoMessage() != nil:
				value.Message.ReactionMessage = &waE2E.ReactionMessage{Text: proto.String("ⒿⓄⒽⓃ")}
			}
		case *events.Message:
			switch value.Message.GetProtocolMessage().GetType() {
			case waE2E.ProtocolMessage_APP_STATE_SYNC_KEY_SHARE:
				value.Info.PushName = "Alice Tan"
				value.RetryCount = int(real.Unix())
			case waE2E.ProtocolMessage_INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC:
				value.Info.PushName = "ⓐⓛⓘⓒⓔ"
			}
		}
	})
	leaked = bytes.Replace(leaked, []byte(`{"v":1,"seq":0,`), []byte(`{"v":1, "seq":0,`), 1)
	review, err := ReviewRecording(leaked, recording)
	if err != nil {
		t.Fatal(err)
	}
	summary := review.String()
	for _, want := range []string{
		`"Hello Alice, see you at 8"`, `"ⓐⓛⓘⓒⓔ"`, `"2026-11-03T09:30:10Z"`, `RetryCount: a number that reads as a real time: "1793698210"`,
		`"Alice Tan@s.whatsapp.net"`, `ReactionMessage.text: more or other than one emoji`, "line 1: holds more than its type",
		"  1  Alice Tan\n", "lines added",
	} {
		if !strings.Contains(summary, want) {
			t.Errorf("summary misses %s:\n%s", want, summary)
		}
	}
	if len(review.Anomalies) != 7 {
		t.Errorf("%d anomalies, want 7:\n%s", len(review.Anomalies), strings.Join(review.Anomalies, "\n"))
	}
	path := filepath.Join(t.TempDir(), "leaked.jsonl")
	if err := os.WriteFile(path, leaked, 0o600); err != nil {
		t.Fatal(err)
	}
	if Approve(path, "mautrix-engineer", time.Now()) == nil {
		t.Fatal("a recording with anomalies was approved")
	}
}

// A line the recorder attempted and lost leaves a gap in the line numbers,
// and lines moved out of order break them too: either is an anomaly at the
// line where the numbers jump, not on every line after it.
func TestAGapInTheLineNumbersIsAnAnomaly(t *testing.T) {
	t.Parallel()
	recording, _ := recordedCase(t, "app-sends")
	lines := bytes.SplitAfter(recording, []byte("\n"))
	lost := bytes.Join(append(append([][]byte{}, lines[:3]...), lines[4:]...), nil)
	moved := bytes.Join(append([][]byte{lines[1], lines[0]}, lines[2:]...), nil)
	for name, changed := range map[string][]byte{"lost": lost, "moved": moved} {
		review, err := ReviewRecording(changed, nil)
		if err != nil {
			t.Fatal(err)
		}
		if name == "lost" && (len(review.Anomalies) != 1 || !strings.HasPrefix(review.Anomalies[0], "line 4: numbered 4, not 3")) ||
			name == "moved" && len(review.Anomalies) != 3 {
			t.Errorf("%s: anomalies %q", name, review.Anomalies)
		}
	}
}

// A verbatim value in a field the reviewed list does not name is an anomaly,
// and so is a number of a time's size in a field not on the size list.
func TestAKeptValueOutsideTheReviewedListsIsAnAnomaly(t *testing.T) {
	t.Parallel()
	checks := newAudit()
	checks.kept, checks.sizes = map[string]bool{}, map[string]bool{}
	image := &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), FileLength: proto.Uint64(1_500_000_000)}
	walker{leaf: checks}.value(image)
	if len(checks.anomalies) != 2 {
		t.Fatalf("anomalies: %q", checks.anomalies)
	}
}

// cleanReport is the report of a recording whose recorder lost nothing.
const cleanReport = `{"recorder failures": 0}`

// toApprove is a copy of a recorded case where a reviewer approves it, with
// report beside it, or none when report is empty.
func toApprove(t *testing.T, report string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "recording.jsonl")
	recording, _ := recordedCase(t, "app-send-audio")
	if err := os.WriteFile(path, recording, 0o600); err != nil {
		t.Fatal(err)
	}
	if report != "" {
		if err := os.WriteFile(ReportPath(path), []byte(report), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return path
}

// Approve stamps a recording only beside the report of a run that closed and
// lost nothing. An observation lost at the end leaves no gap in the line
// numbers; the report's count is its one trace.
func TestApproveNeedsACleanRecorderReport(t *testing.T) {
	t.Parallel()
	for name, report := range map[string]string{
		"no report":              "",
		"a lost line":            `{"recorder failures": 1}`,
		"a report with no count": `{"emoji WAWebProtobufsE2E.ReactionMessage.text": 2}`,
		"a clean report":         cleanReport,
	} {
		t.Run(name, func(t *testing.T) {
			path := toApprove(t, report)
			err := Approve(path, Approver, time.Now())
			clean := report == cleanReport
			if clean != (err == nil) || clean != (CheckReviewed(path) == nil) {
				t.Errorf("Approve = %v; want a stamp only beside a clean report", err)
			}
		})
	}
}

func TestAStampCoversExactlyTheReviewedBytes(t *testing.T) {
	t.Parallel()
	path := toApprove(t, cleanReport)
	if CheckReviewed(path) == nil {
		t.Fatal("an unstamped recording passed")
	}
	if Approve(path, "", time.Now()) == nil {
		t.Fatal("a stamp without a reviewer was written")
	}
	if err := Approve(path, Approver, time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := CheckReviewed(path); err != nil {
		t.Fatal(err)
	}
	file, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.WriteString("{}\n"); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if CheckReviewed(path) == nil {
		t.Fatal("a recording changed after its review passed")
	}
}

// Only the security engineer approves a recording, on a date: a stamp for the
// right bytes by anyone else (its author among them), or with no date, does
// not pass, and Approve writes no such stamp.
func TestOnlyTheSecurityEngineersDatedStampPasses(t *testing.T) {
	t.Parallel()
	path := toApprove(t, cleanReport)
	if Approve(path, "mautrix-engineer", time.Now()) == nil {
		t.Error("the author approved their own recording")
	}
	recording, _ := recordedCase(t, "app-send-audio")
	sum := sha256.Sum256(recording)
	for _, stamp := range []Stamp{
		{Reviewer: "mautrix-engineer (author; security-engineer review pending)", Reviewed: "2026-11-03"},
		{Reviewer: "security-engineer, mautrix-engineer", Reviewed: "2026-11-03"},
		{Reviewer: Approver, Reviewed: "today"},
		{Reviewer: Approver},
	} {
		stamp.SHA256 = hex.EncodeToString(sum[:])
		encoded, err := json.Marshal(stamp)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path+".review", encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		if CheckReviewed(path) == nil {
			t.Errorf("a stamp by %q on %q passed", stamp.Reviewer, stamp.Reviewed)
		}
	}
}
