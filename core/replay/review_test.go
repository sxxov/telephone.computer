package replay

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay/layout"
	"telephone.computer/shared/harness/templates"
)

// Nothing recorded is committed unreviewed: every recording under testdata
// carries a stamp for its exact bytes, so a recording changed after its
// review, or never reviewed, fails here. So does the output made from one in
// the testdata of a package whose tests read recordings: this package's, and
// each network package's, whose tests read its seed cases.
func TestEveryCommittedRecordingIsReviewed(t *testing.T) {
	t.Parallel()
	recordings.CheckEach(t, func(t *testing.T, path string, _ []byte) {
		if err := CheckReview(path); err != nil {
			t.Error(err)
		}
	})
	swept := map[string][]string{layout.Testdata: reviewedLists}
	for _, testdata := range recordings.ListTestdata(t) {
		swept[testdata] = nil
	}
	for testdata, lists := range swept {
		problems, err := findUnstampedOutput(testdata, lists)
		if err != nil {
			t.Fatal(err)
		}
		for _, problem := range problems {
			t.Error(problem)
		}
	}
}

// reviewedLists are the files at the top of this package's testdata: the field lists the scrubber's rules decide,
// made from whatsmeow's types, not from a recording, and reviewed as a diff.
var reviewedLists = []string{"kept-fields.golden", "size-fields.golden", "structure-fields.golden"}

// findUnstampedOutput returns every problem with the output made from recordings under testdata: a file in a folder
// under it (a network's, testdata/<network>/..., or a case's, testdata/<case>/...) without the Approver's stamp for its
// bytes, and a file at the top that is not one of lists, the files there made from no recording, which would escape the
// stamp: a golden takes any name. Output made from a recording is stamped whichever test writes it. A stamp is a file
// the sweep would pass over too, so each is held to CheckReview for the file beside it, a reviewed list's as any
// other's, and one with no file beside it is a problem. A file in a folder needs a stamp, which is checked as a stamp.
func findUnstampedOutput(testdata string, lists []string) ([]string, error) {
	var problems []string
	err := filepath.WalkDir(testdata, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		switch {
		case filepath.Ext(path) == layout.StampSuffix:
			covered := strings.TrimSuffix(path, layout.StampSuffix)
			if _, err := os.Stat(covered); err != nil {
				problems = append(problems, path+": a stamp with no file beside it")
			} else if err := CheckReview(covered); err != nil {
				problems = append(problems, err.Error())
			}
		case filepath.Dir(path) == filepath.Clean(testdata):
			if !slices.Contains(lists, entry.Name()) {
				problems = append(problems, path+": output made from a recording goes in a folder under testdata")
			}
		default:
			if _, err := os.Stat(path + layout.StampSuffix); errors.Is(err, fs.ErrNotExist) {
				problems = append(problems, path+": no review stamp beside it: run the review tool")
			} else if err != nil {
				return err
			}
		}
		return nil
	})
	return problems, err
}

// Output made from a recording is held to the Approver's stamp by where it sits, not by the test that writes it: an
// unstamped or stale golden in a folder under testdata fails, as does any file at the top that is no reviewed list,
// a golden or not. So does a file under a stamp's name that is not exactly what the review tool writes: one with no
// file beside it, one with a field no stamp has, one with more after its stamp, and one with a key twice, whose
// decoder keeps the last. A reviewed list's stamp is checked as any other: one for bytes the list no longer holds
// fails. Each stamp but the stale ones covers a file of the stamped golden's bytes, so it fails for its own fault.
func TestEveryReplayGoldenCarriesTheApproversStamp(t *testing.T) {
	t.Parallel()
	testdata := t.TempDir()
	at := func(parts ...string) string { return filepath.Join(append([]string{testdata}, parts...)...) }
	stamped, unstamped, stale := at("whatsapp", "a.golden"), at("whatsapp", "deep", "b.golden"), at("whatsapp", "c.golden")
	stray, strayText, doubled := at("d.golden"), at("e.txt"), at("whatsapp", "g.golden")
	widened, trailed, staleList := at(reviewedLists[0]), at(reviewedLists[1]), at(reviewedLists[2])
	orphan := at("whatsapp", "f.golden"+layout.StampSuffix)
	err := os.MkdirAll(filepath.Dir(unstamped), 0o755)
	for _, path := range []string{stamped, unstamped, stale, stray, strayText, doubled, widened, trailed, staleList} {
		err = errors.Join(err, os.WriteFile(path, []byte("a\n"), 0o600))
	}
	err = errors.Join(err, ApproveReviewOutput(stamped, ReviewApprover), ApproveReviewOutput(stale, ReviewApprover),
		ApproveReviewOutput(staleList, ReviewApprover), os.WriteFile(stale, []byte("c\n"), 0o600),
		os.WriteFile(staleList, []byte("a list, changed\n"), 0o600))
	stamp, readErr := os.ReadFile(stamped + layout.StampSuffix)
	var fields map[string]any
	if err = errors.Join(err, readErr, json.Unmarshal(stamp, &fields)); err != nil {
		t.Fatal(err)
	}
	key, keyErr := json.Marshal(slices.Sorted(maps.Keys(fields))[0]) // a key of the stamp's, which doubled has twice
	fields["f"] = "g"
	wide, wideErr := json.Marshal(fields)
	err = errors.Join(keyErr, wideErr, os.WriteFile(orphan, stamp, 0o600),
		os.WriteFile(widened+layout.StampSuffix, wide, 0o600),
		os.WriteFile(trailed+layout.StampSuffix, append(slices.Clone(stamp), "h\n"...), 0o600),
		os.WriteFile(doubled+layout.StampSuffix, slices.Concat([]byte("{"), key, []byte(`:"g",`), stamp[1:]), 0o600))
	if err != nil {
		t.Fatal(err)
	}
	problems, err := findUnstampedOutput(testdata, reviewedLists)
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(problems, "\n")
	for _, want := range []string{unstamped, stale, stray, strayText, orphan, widened, trailed, doubled, staleList} {
		if !strings.Contains(joined, want) {
			t.Errorf("found no problem with %s", want)
		}
	}
	if len(problems) != 9 {
		t.Errorf("found %q; want one problem for each of the nine", problems)
	}
}

// A database under a network's testdata, such as an upgrade fixture's, is held to the Approver's stamp by where it sits,
// as any file there is, and the stamp covers its exact bytes: an unstamped one fails the sweep, and so does a stamped one
// with a byte changed where no row shows it, from one byte that is not UTF-8 to another, which a digest of text would
// read alike, as U+FFFD. Its stamped neighbour passes.
func TestADatabaseUnderTestdataIsHeldToAStampOverItsExactBytes(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]func(path string) error{
		"unstamped":                            func(path string) error { return os.Remove(path + layout.StampSuffix) },
		"a byte changed where no row shows it": func(path string) error { return setFreeByte(path, 0xff) },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			testdata := t.TempDir()
			data := filepath.Join(testdata, "whatsapp", "upgrade", "pins", "data")
			kept, changed := filepath.Join(data, "core.sqlite"), filepath.Join(data, "networks", "whatsapp.sqlite")
			for _, path := range []string{kept, changed} {
				templates.WriteDatabase(t, path, "CREATE TABLE chat (title TEXT)", "INSERT INTO chat VALUES ('lorem ipsum')")
				if err := errors.Join(setFreeByte(path, 0xfe), ApproveReviewOutput(path, ReviewApprover)); err != nil {
					t.Fatal(err)
				}
			}
			if err := change(changed); err != nil {
				t.Fatal(err)
			}
			problems, err := findUnstampedOutput(testdata, nil)
			if err != nil {
				t.Fatal(err)
			}
			if len(problems) != 1 || !strings.Contains(problems[0], changed) {
				t.Errorf("found %q; want one problem, with %s", problems, changed)
			}
		})
	}
}

// Approval refuses what the review cannot show whole: a database with an anomaly, and bytes that are neither a database
// nor UTF-8 text, which nothing shows. It stamps neither.
func TestApprovalRefusesWhatTheReviewCannotShowWhole(t *testing.T) {
	t.Parallel()
	for name, write := range map[string]func(t *testing.T, path string) error{
		"a database with a journal beside it": func(t *testing.T, path string) error {
			templates.WriteDatabase(t, path, "CREATE TABLE chat (title TEXT)")
			return os.WriteFile(path+"-wal", []byte("pages"), 0o600)
		},
		"bytes that are no database": func(_ *testing.T, path string) error {
			return os.WriteFile(path, []byte{0xfe, 0xff}, 0o600)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "core.sqlite")
			if err := write(t, path); err != nil {
				t.Fatal(err)
			}
			if err := ApproveReviewOutput(path, ReviewApprover); err == nil {
				t.Error("approved")
			}
			if _, err := os.Stat(path + layout.StampSuffix); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("a stamp was written: %v", err)
			}
		})
	}
}

// setFreeByte sets a byte in the free space of the last page of the database at path, whose one small row sits at the
// page's end, so no row shows the change.
func setFreeByte(path string, value byte) error {
	database, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	database[len(database)-1024] = value
	return os.WriteFile(path, database, 0o600)
}

// rewrite changes typed values in a recording, line by line, and writes each
// line back as the recorder would: a leak a scrubber bug could leave.
func rewrite(recording []byte, change func(value any)) ([]byte, error) {
	entries, err := ReadRecording(bytes.NewReader(recording))
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	for _, entry := range entries {
		line := entry.RecordingLine
		if entry.Decoded != nil {
			change(entry.Decoded)
			if line.Value, err = encode(reflect.ValueOf(entry.Decoded)); err != nil {
				return nil, err
			}
		}
		raw, err := marshalRecordingLine(line)
		if err != nil {
			return nil, err
		}
		out.Write(raw)
	}
	return out.Bytes(), nil
}

// The review finds nothing in a recorded case, as recorded or recorded
// again, and lists what a person must still judge: values kept verbatim,
// mapped JIDs, masked names.
func TestTheReviewOfEachRecordedCaseHasNoAnomaly(t *testing.T) {
	t.Parallel()
	recordings.CheckEach(t, func(t *testing.T, _ string, raw []byte) {
		entries, err := ReadRecording(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		again, err := recordAgain(t, entries, testKey)
		if err != nil {
			t.Fatal(err)
		}
		for _, recording := range [][]byte{raw, again} {
			clean, err := ReviewRecording(recording, nil)
			if err != nil {
				t.Fatal(err)
			}
			if clean.Lines != len(entries) || len(clean.Withheld) != 0 || len(clean.Anomalies) != 0 || len(clean.JIDs) == 0 || clean.Times == 0 {
				t.Errorf("summary:\n%s", clean)
			}
		}
	})
	sends, err := ReviewRecording(recordings.ReadCase(t, whatsApp, "app-sends"), nil)
	if err != nil {
		t.Fatal(err)
	}
	history, err := ReviewRecording(recordings.ReadCase(t, whatsApp, "pairing-history"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if sends.Tokens["WAWebProtobufsE2E.ImageMessage.mimetype image/jpeg"] == 0 || sends.Text == 0 || history.Text == 0 || history.Secrets == 0 {
		t.Errorf("summaries:\n%s\n%s", sends, history)
	}
}

// recordLeakable returns a recording that holds every kind of value a scrubber bug
// could leave: the history case's messages and the sends, recorded again
// as one.
func recordLeakable(t *testing.T) ([]byte, error) {
	history, historyErr := readSeedCase(t, "pairing-history")
	sends, sendsErr := readSeedCase(t, "app-sends")
	if err := errors.Join(historyErr, sendsErr); err != nil {
		return nil, err
	}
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
	recording, err := recordLeakable(t)
	if err != nil {
		t.Fatal(err)
	}
	real := time.Date(2026, 11, 3, 9, 30, 10, 0, time.UTC)
	leaked, err := rewrite(recording, func(value any) {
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
			case waE2E.ProtocolMessage_REVOKE, waE2E.ProtocolMessage_EPHEMERAL_SETTING,
				waE2E.ProtocolMessage_EPHEMERAL_SYNC_RESPONSE, waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION,
				waE2E.ProtocolMessage_APP_STATE_SYNC_KEY_REQUEST, waE2E.ProtocolMessage_MSG_FANOUT_BACKFILL_REQUEST,
				waE2E.ProtocolMessage_APP_STATE_FATAL_EXCEPTION_NOTIFICATION,
				waE2E.ProtocolMessage_SHARE_PHONE_NUMBER, waE2E.ProtocolMessage_MESSAGE_EDIT,
				waE2E.ProtocolMessage_PEER_DATA_OPERATION_REQUEST_MESSAGE,
				waE2E.ProtocolMessage_PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
				waE2E.ProtocolMessage_REQUEST_WELCOME_MESSAGE, waE2E.ProtocolMessage_BOT_FEEDBACK_MESSAGE,
				waE2E.ProtocolMessage_MEDIA_NOTIFY_MESSAGE,
				waE2E.ProtocolMessage_CLOUD_API_THREAD_CONTROL_NOTIFICATION,
				waE2E.ProtocolMessage_LID_MIGRATION_MAPPING_SYNC, waE2E.ProtocolMessage_REMINDER_MESSAGE,
				waE2E.ProtocolMessage_BOT_MEMU_ONBOARDING_MESSAGE, waE2E.ProtocolMessage_STATUS_MENTION_MESSAGE,
				waE2E.ProtocolMessage_STOP_GENERATION_MESSAGE, waE2E.ProtocolMessage_LIMIT_SHARING,
				waE2E.ProtocolMessage_AI_PSI_METADATA, waE2E.ProtocolMessage_AI_QUERY_FANOUT,
				waE2E.ProtocolMessage_GROUP_MEMBER_LABEL_CHANGE, waE2E.ProtocolMessage_AI_MEDIA_COLLECTION_MESSAGE,
				waE2E.ProtocolMessage_MESSAGE_UNSCHEDULE, waE2E.ProtocolMessage_CHAT_THEME_SETTING,
				waE2E.ProtocolMessage_AI_METADATA_OPERATION, waE2E.ProtocolMessage_MARK_AS_VERIFIED_ACTION,
				waE2E.ProtocolMessage_COEX_STATE_SYNC, waE2E.ProtocolMessage_ACP2_SETTING,
				waE2E.ProtocolMessage_SHARED_DEVICE_CONTACT_HASH_KEY_SHARE,
				waE2E.ProtocolMessage_SHARED_DEVICE_CONTACT_HASH_KEY_REQUEST,
				waE2E.ProtocolMessage_GROUP_ROOT_KEY_REQUEST, waE2E.ProtocolMessage_GROUP_ROOT_KEY_SHARE,
				waE2E.ProtocolMessage_MEMBERSHIP_FORM_KEY_FINGERPRINT_VERIFICATION,
				waE2E.ProtocolMessage_DRAFT_MESSAGE_SYNC, waE2E.ProtocolMessage_COMPANION_RECOVERY_KEY_DISTRIBUTION:
			}
		}
	})
	if err != nil {
		t.Fatal(err)
	}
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
	if ApproveReview(recordings.Stage(t, leaked, cleanReport), ReviewApprover) == nil {
		t.Fatal("a recording with anomalies was approved")
	}
}

// A line the recorder attempted and lost leaves a gap in the line numbers,
// and lines moved out of order break them too: either is an anomaly at the
// line where the numbers jump, not on every line after it.
func TestAGapInTheLineNumbersIsAnAnomaly(t *testing.T) {
	t.Parallel()
	lines := bytes.SplitAfter(recordings.ReadCase(t, whatsApp, "app-sends"), []byte("\n"))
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
	valueWalk{leaf: checks}.walkValue(image)
	if len(checks.anomalies) != 2 {
		t.Fatalf("anomalies: %q", checks.anomalies)
	}
}

// cleanReport is the report of a recording whose recorder lost nothing.
var cleanReport = map[string]int{ReportFailuresKey: 0}

// A recorder's report reads as the review's summary does, by one writer: what was kept verbatim or as a size and what
// was dropped, each counted by field, then the observations lost. What was mapped or turned into filler is the
// scrubber working, and is left out.
func TestARecorderReportReadsAsCountsByField(t *testing.T) {
	t.Parallel()
	got := ReviewReport(map[string]int{
		"keep types.MessageInfo.Type": 3, "size WAWebProtobufsE2E.ImageMessage.fileLength": 1,
		"drop WAWebProtobufsE2E.Message.unknown": 2, "id types.MessageInfo.ID": 9, ReportFailuresKey: 1,
		"unnamed-time WAWebProtobufsHistorySync.Conversation.pinned": 4,
		"unnamed-text-time binary.Node.Attrs{expiration}":            1,
	}).String()
	want := "recorder report:\n" +
		"kept verbatim:\n       3  types.MessageInfo.Type\n" +
		"kept as a size:\n       1  WAWebProtobufsE2E.ImageMessage.fileLength\n" +
		"dropped:\n       2  WAWebProtobufsE2E.Message.unknown\n" +
		"rebased as a time by its value alone, so a replay will not move it (list the field in timePaths):\n" +
		"       4  WAWebProtobufsHistorySync.Conversation.pinned\n" +
		"mapped as text though it reads as a time, so a replay serves keyed digits (name the field as a time and " +
		"record the case again):\n       1  binary.Node.Attrs{expiration}\n" +
		"observations lost: 1\n"
	if got != want {
		t.Errorf("the report reads\n%s\nwant\n%s", got, want)
	}
}

// Approve stamps a recording only beside the report of a run that closed and
// lost nothing. An observation lost at the end leaves no gap in the line
// numbers; the report's count is its one trace. An integer rebased as a time
// by its value alone is refused too, until timePaths names its field, as a
// replay moves only the times a field names: once it does, the same report
// and recording approve, with nothing recorded again. A time a string held,
// mapped as text, stays refused once its field is named: its digits are keyed,
// so the case is recorded again.
func TestApproveNeedsACleanRecorderReport(t *testing.T) {
	t.Parallel()
	for name, report := range map[string]map[string]int{
		"no report":              nil,
		"a lost line":            {ReportFailuresKey: 1},
		"a report with no count": {"emoji WAWebProtobufsE2E.ReactionMessage.text": 2},
		"a time in an unnamed field": {
			ReportFailuresKey: 0, "unnamed-time WAWebProtobufsHistorySync.Conversation.pinned": 1,
		},
		"a time timePaths now names": {
			ReportFailuresKey: 0, "unnamed-time " + formatFieldPath(&waSyncAction.CustomerDataAction{}, "lastOrder"): 1,
		},
		"a time mapped as text": {ReportFailuresKey: 0, "unnamed-text-time binary.Node.Attrs{expiration}": 1},
		"a time mapped as text in a field timePaths now names": {
			ReportFailuresKey: 0, "unnamed-text-time " + formatFieldPath(&waSyncAction.CustomerDataAction{}, "lastOrder"): 1,
		},
		"a clean report": cleanReport,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := recordings.Stage(t, recordings.ReadCase(t, whatsApp, "app-send-audio"), report)
			err := ApproveReview(path, ReviewApprover)
			clean := name == "a clean report" || name == "a time timePaths now names"
			if clean != (err == nil) || clean != (CheckReview(path) == nil) {
				t.Errorf("Approve = %v; want a stamp only beside a clean report", err)
			}
		})
	}
}

func TestAStampCoversExactlyTheReviewedBytes(t *testing.T) {
	t.Parallel()
	path := recordings.Stage(t, recordings.ReadCase(t, whatsApp, "app-send-audio"), cleanReport)
	if CheckReview(path) == nil {
		t.Fatal("an unstamped recording passed")
	}
	if ApproveReview(path, "") == nil {
		t.Fatal("a stamp without a reviewer was written")
	}
	if err := ApproveReview(path, ReviewApprover); err != nil {
		t.Fatal(err)
	}
	if err := CheckReview(path); err != nil {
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
	if CheckReview(path) == nil {
		t.Fatal("a recording changed after its review passed")
	}
}

// The digest reads a byte that is not UTF-8 as U+FFFD, so a stamp for a recording holding U+FFFD would cover one
// holding that byte in its place if both were hashed as text; bytes that are not UTF-8 are hashed as bytes instead, so
// the stamp does not pass them, and the review refuses a recording that is not UTF-8.
func TestAStampForUFFFDDoesNotCoverAByteThatIsNotUTF8(t *testing.T) {
	t.Parallel()
	recording := recordings.ReadCase(t, whatsApp, "app-send-audio")
	path := recordings.Stage(t, recording, cleanReport)
	reviewed := HashForReview(append(bytes.Clone(recording), "\uFFFD"...))
	stamp, err := encodeStamp(ReviewStamp{Digest: reviewed, Reviewer: ReviewApprover, Reviewed: "2026-11-03"})
	err = errors.Join(err, os.WriteFile(path+layout.StampSuffix, stamp, 0o600))
	for _, invalid := range []byte{0xfe, 0xff} {
		changed := append(bytes.Clone(recording), invalid)
		if err := errors.Join(err, os.WriteFile(path, changed, 0o600)); err != nil {
			t.Fatal(err)
		}
		if err := CheckReview(path); err == nil || !strings.Contains(err.Error(), "changed since") {
			t.Errorf("the stamp for a recording ending in U+FFFD passed one ending in the byte %#x: %v", invalid, err)
		}
		if _, err := ReviewRecording(changed, nil); err == nil || !strings.Contains(err.Error(), "not UTF-8") {
			t.Errorf("the review read a recording ending in the byte %#x: %v", invalid, err)
		}
	}
}

// Only the security engineer approves a recording, on a date: a stamp for the
// right bytes by anyone else (its author among them), or with no date, does
// not pass, and Approve writes no such stamp.
func TestOnlyTheSecurityEngineersDatedStampPasses(t *testing.T) {
	t.Parallel()
	recording := recordings.ReadCase(t, whatsApp, "app-send-audio")
	path := recordings.Stage(t, recording, cleanReport)
	if ApproveReview(path, "mautrix-engineer") == nil {
		t.Error("the author approved their own recording")
	}
	review, err := ReviewRecording(recording, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, stamp := range []ReviewStamp{
		{Reviewer: "mautrix-engineer (author; security-engineer review pending)", Reviewed: "2026-11-03"},
		{Reviewer: "security-engineer, mautrix-engineer", Reviewed: "2026-11-03"},
		{Reviewer: ReviewApprover, Reviewed: "today"},
		{Reviewer: ReviewApprover},
	} {
		stamp.Digest = review.Digest
		encoded, err := encodeStamp(stamp)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path+layout.StampSuffix, encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := CheckReview(path); err == nil || !strings.Contains(err.Error(), "is stamped by") {
			t.Errorf("a stamp by %q on %q passed: %v", stamp.Reviewer, stamp.Reviewed, err)
		}
	}
}
