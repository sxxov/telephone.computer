package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/coder/websocket"

	"telephone.computer/connector-runtime/localmatrix"
)

// targetScript is a target job's fake worker: it admits the device's target
// window (and a refine job's draft), then answers as told.
type targetScript struct {
	// fail, when set, is the error frame the worker sends instead of an answer.
	fail string
	// answerRevision is the draft revision a refine job's answer names.
	answerRevision int64
	events         []map[string]any
	draft          map[string]any
}

var errTargetFailed = errors.New("scripted failure")

func (f *fakeAPI) workTarget(ctx context.Context, conn *websocket.Conn, job *fakeJob) error {
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"kind":"ready"}`)); err != nil {
		return err
	}
	var begin descriptor
	var raw []json.RawMessage
	var draft map[string]any
	ended := false
	for !ended || (job.kind == "refine" && draft == nil) {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return err
		}
		var frame struct {
			Kind   string            `json:"kind"`
			Events []json.RawMessage `json:"sourceMessageEvents"`
			descriptor
		}
		if err := json.Unmarshal(data, &frame); err != nil {
			return err
		}
		switch frame.Kind {
		case "window_begin":
			begin = frame.descriptor
		case "events":
			raw = append(raw, frame.Events...)
		case "window_end":
			ended = true
		case "draft":
			_ = json.Unmarshal(data, &draft)
		}
	}
	events, _, err := decodeWindow(raw, begin)
	if err != nil {
		return err
	}
	f.mu.Lock()
	script := job.target
	script.events, script.draft = events, draft
	f.mu.Unlock()
	if script.fail != "" {
		_ = conn.Write(ctx, websocket.MessageText, []byte(fmt.Sprintf(`{"kind":"error","code":%q}`, script.fail)))
		return errTargetFailed
	}
	if job.kind != "refine" {
		return nil
	}
	answer, _ := json.Marshal(map[string]any{"kind": "refined", "draftRevision": script.answerRevision,
		"text": fmt.Sprintf("Revised (%v): %v", draft["instruction"], draft["text"])})
	return conn.Write(ctx, websocket.MessageText, answer)
}

// targetJobService starts a service for target jobs on a chat no paid group funds,
// so its own uploads stay out of the way; saved holds the chat's messages.
func targetJobService(t *testing.T, saved int) (*Service, *fakeAPI, chan struct{}, *localmatrix.Store) {
	t.Helper()
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	for index := range saved {
		saveMessage(t, store, fmt.Sprintf("m%d", index), sent.Add(time.Duration(index)*time.Second), fmt.Sprintf("text %d", index))
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.notEntitled[testChat.Key()] = true
	cfg := testConfig(db, api, clock)
	cfg.Limits.SuggestContext = 8
	service, hints := startTestService(t, cfg, store)
	return service, api, hints, store
}

func (f *fakeAPI) addTargetJob(id, kind string, script *targetScript) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.jobs[id] = &fakeJob{kind: kind, chatKey: testChat.Key(), target: script}
}

func awaitJob(t *testing.T, service *Service, hints chan struct{}, id string) JobStream {
	t.Helper()
	awaitStatus(t, hints, func() bool { return service.JobState(id).State != "streaming" })
	return service.JobState(id)
}

func eventTexts(events []map[string]any) []string {
	texts := make([]string, len(events))
	for index, event := range events {
		texts[index] = fmt.Sprintf("%v:%v", event["kind"], event["text"])
	}
	return texts
}

func TestASuggestJobStreamsItsTargetAfterTheEightMessagesBeforeIt(t *testing.T) {
	service, api, hints, _ := targetJobService(t, 12)
	api.addTargetJob("suggest-1", "suggest", &targetScript{})
	job := TargetJob{JobID: "suggest-1", Kind: "suggest", Chat: testChat, TargetMessageID: "m10"}
	if stream, err := service.StreamJob(job); err != nil || stream.State != "streaming" {
		t.Fatalf("start = %+v, %v", stream, err)
	}
	if stream := awaitJob(t, service, hints, "suggest-1"); stream.State != "done" || stream.Refined != nil {
		t.Fatalf("suggest stream = %+v", stream)
	}
	api.mu.Lock()
	events := api.jobs["suggest-1"].target.events
	api.mu.Unlock()
	want := []string{}
	for index := 2; index <= 10; index++ {
		want = append(want, fmt.Sprintf("message:text %d", index))
	}
	if got := eventTexts(events); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("target window = %v, want %v", got, want)
	}
	// Asking again reads the ended stream; nothing is streamed twice.
	if stream, err := service.StreamJob(job); err != nil || stream.State != "done" ||
		api.count("POST /v2/jobs/suggest-1/stream-ticket") != 1 {
		t.Fatalf("second ask = %+v, %v, %d tickets", stream, err, api.count("POST /v2/jobs/suggest-1/stream-ticket"))
	}
	if stream := service.JobState("never-asked"); stream.State != "unknown" {
		t.Fatalf("unknown job = %+v", stream)
	}
}

func TestATargetWindowCarriesCurrentTextWithinItsEventBound(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	for index := range 12 {
		saveMessage(t, store, fmt.Sprintf("m%d", index), sent.Add(time.Duration(index)*time.Second), fmt.Sprintf("text %d", index))
	}
	insertEdit(t, db, "m6", "rev-6", "text 6 edited", sent.Add(time.Minute))
	insertEdit(t, db, "m10", "rev-10", "target edited", sent.Add(2*time.Minute))
	service := &Service{cfg: Config{Readers: db, Limits: Limits{SuggestContext: 8}}}
	w, ok, err := service.targetWindow(context.Background(), testChat, "m10")
	if err != nil || !ok {
		t.Fatalf("target window: %v, %v", ok, err)
	}
	// Nine events: the target and its edit, then six earlier messages with m6's edit; m11 comes after.
	want := "[message:text 4 message:text 5 message:text 6 message:text 7 message:text 8 message:text 9 " +
		"message:text 10 edit:text 6 edited edit:target edited]"
	texts := []string{}
	for _, row := range w.Rows {
		texts = append(texts, map[localmatrix.ChatRowKind]string{localmatrix.ChatRowMessage: "message",
			localmatrix.ChatRowEdit: "edit"}[row.Kind]+":"+row.Text)
	}
	if fmt.Sprint(texts) != want || w.FromSeq != w.Rows[0].Sequence || w.ThroughSeq != w.Rows[len(w.Rows)-1].Sequence {
		t.Fatalf("target window = %v (%d..%d)", texts, w.FromSeq, w.ThroughSeq)
	}
	if _, ok, err := service.targetWindow(context.Background(), testChat, "missing"); ok || err != nil {
		t.Fatalf("a message not on this device = %v, %v", ok, err)
	}
}

func TestTargetRowsLeaveOutRemovedTargetsAndMessagesAfterTheTarget(t *testing.T) {
	row := func(sequence int64, message string, kind localmatrix.ChatRowKind, removed bool) localmatrix.ChatRow {
		return localmatrix.ChatRow{Sequence: sequence, MessageID: message, Kind: kind, Removed: removed}
	}
	target := []localmatrix.ChatRow{row(5, "t", localmatrix.ChatRowMessage, false), row(7, "t", localmatrix.ChatRowMessage, false)}
	newestFirst := []localmatrix.ChatRow{
		row(7, "t", localmatrix.ChatRowMessage, false), row(6, "late", localmatrix.ChatRowMessage, false),
		row(5, "t", localmatrix.ChatRowMessage, false), row(4, "late", localmatrix.ChatRowMessage, false),
		row(3, "gone", localmatrix.ChatRowMessage, true), row(2, "b", localmatrix.ChatRowMessage, false),
		row(1, "a", localmatrix.ChatRowMessage, false),
	}
	picked, ok := targetRows(target, newestFirst, 1)
	if !ok || len(picked) != 2 || picked[0].Sequence != 5 || picked[1].Sequence != 7 {
		t.Fatalf("a two-part target alone fills a bound of one earlier message: %v %v", picked, ok)
	}
	picked, ok = targetRows(target, newestFirst, 8)
	if !ok || fmt.Sprint(sequences(picked)) != "[1 2 5 7]" {
		t.Fatalf("picked = %v", sequences(picked))
	}
	newestFirst[2].Removed = true
	if _, ok := targetRows(target, newestFirst, 8); ok {
		t.Fatal("a removed target was streamed")
	}
}

func sequences(rows []localmatrix.ChatRow) []int64 {
	out := make([]int64, len(rows))
	for index, row := range rows {
		out[index] = row.Sequence
	}
	return out
}

func TestARefineJobStreamsTheDraftAndKeepsOnlyTheAnswerForItsRevision(t *testing.T) {
	service, api, hints, _ := targetJobService(t, 4)
	api.addTargetJob("refine-1", "refine", &targetScript{answerRevision: 4})
	api.addTargetJob("refine-2", "refine", &targetScript{answerRevision: 3})
	draft := &Draft{Revision: 4, Text: "ok i come at 8", Instruction: "warmer"}
	for _, id := range []string{"refine-1", "refine-2"} {
		if _, err := service.StreamJob(TargetJob{JobID: id, Kind: "refine", Chat: testChat, TargetMessageID: "m3", Draft: draft}); err != nil {
			t.Fatal(err)
		}
	}
	answered := awaitJob(t, service, hints, "refine-1")
	if answered.State != "done" || answered.Refined == nil ||
		*answered.Refined != (Refined{DraftRevision: 4, Text: "Revised (warmer): ok i come at 8"}) {
		t.Fatalf("refined = %+v", answered)
	}
	api.mu.Lock()
	sent := api.jobs["refine-1"].target.draft
	api.mu.Unlock()
	if fmt.Sprint(sent) != "map[draftRevision:4 instruction:warmer kind:draft text:ok i come at 8]" {
		t.Fatalf("draft frame = %v", sent)
	}
	// An answer for another draft revision is not kept.
	if stale := awaitJob(t, service, hints, "refine-2"); stale.State != "failed" || stale.Code != "no_refinement" || stale.Refined != nil {
		t.Fatalf("stale answer = %+v", stale)
	}
	if _, err := service.StreamJob(TargetJob{JobID: "refine-3", Kind: "refine", Chat: testChat, TargetMessageID: "m3"}); err == nil {
		t.Fatal("a refine job without its draft was accepted")
	}
}

func TestATargetJobThatCannotBeStreamedSaysWhy(t *testing.T) {
	service, api, hints, _ := targetJobService(t, 3)
	api.addTargetJob("suggest-fail", "suggest", &targetScript{fail: "invalid_window"})
	cases := map[string]TargetJob{
		"suggest-fail":    {JobID: "suggest-fail", Kind: "suggest", Chat: testChat, TargetMessageID: "m2"},
		"suggest-missing": {JobID: "suggest-missing", Kind: "suggest", Chat: testChat, TargetMessageID: "m9"},
		"suggest-unknown": {JobID: "suggest-unknown", Kind: "suggest", Chat: testChat, TargetMessageID: "m1"},
	}
	want := map[string]string{"suggest-fail": "invalid_window", "suggest-missing": "target_unavailable",
		"suggest-unknown": "unknown_job"}
	for _, job := range cases {
		if _, err := service.StreamJob(job); err != nil {
			t.Fatal(err)
		}
	}
	for id, code := range want {
		if stream := awaitJob(t, service, hints, id); stream.State != "failed" || stream.Code != code {
			t.Fatalf("%s = %+v, want %s", id, stream, code)
		}
	}
	if api.count("POST /v2/jobs/suggest-missing/stream-ticket") != 0 {
		t.Fatal("a target not on this device was streamed")
	}
}
