package chats

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

// edit is the test window of text as an edit cuts it, its message (upload's ids) at revision.
func edit(text, revision string, ids ...string) apiv1server.UploadWindowRequest {
	req := upload(text, window.WaitMax, ids...)
	req.Kind, req.Messages[0].Revision = apiv1.WindowKind_WINDOW_KIND_EDIT, revision
	req.WindowKey = DeriveKey(req)
	return req
}

// makeHistory returns the test window of text as the memory import cuts it.
func makeHistory(text string) apiv1server.UploadWindowRequest {
	req := upload(text, window.WaitMax)
	req.Kind = apiv1.WindowKind_WINDOW_KIND_HISTORY
	req.WindowKey = DeriveKey(req)
	return req
}

// checkSummarisedAs fails t unless uploading req answers a summary of memories memories.
func checkSummarisedAs(t testing.TB, s *Service, ctx context.Context, req apiv1server.UploadWindowRequest,
	memories uint32,
) {
	if res, err := s.UploadWindow(ctx, req); err != nil || res.GetSummary().GetMemories() != memories {
		t.Fatalf("UploadWindow = %v, %v; want a summary of %d memories", res, err, memories)
	}
}

// listCiting lists the test user's memories of the test chat citing message id, through MemoryService.
func listCiting(t testing.TB, s *Service, ctx context.Context, id string) []*apiv1.Memory {
	res, err := NewMemories(s).BySources(ctx, apiv1server.BySourcesRequest{ChatKey: chat, MessageIds: []string{id}})
	if err != nil {
		t.Fatal(err)
	}
	return res.GetMemories()
}

// The states of a memory, as MemoryService shows them.
const (
	current     = apiv1.MemoryState_MEMORY_STATE_CURRENT
	superseded  = apiv1.MemoryState_MEMORY_STATE_SUPERSEDED
	invalidated = apiv1.MemoryState_MEMORY_STATE_INVALIDATED
)

// listStates lists the state of each of the test chat's memories citing message id, by what it cites (listCited).
func listStates(t testing.TB, s *Service, ctx context.Context, id string) map[string]apiv1.MemoryState {
	out := map[string]apiv1.MemoryState{}
	for _, m := range listCiting(t, s, ctx, id) {
		out[strings.Join(listCited([]*apiv1.Memory{m}), " ")] = m.GetState()
	}
	return out
}

// deleteSource deletes the test chat's messages ids through DeleteSource, failing t should it fail.
func deleteSource(t testing.TB, s *Service, ctx context.Context, ids ...string) {
	if _, err := s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat, MessageIds: ids}); err != nil {
		t.Fatal(err)
	}
}

// listCited returns the messages the memories cite, each as its id@revision, in order: what tells the tests' memories
// apart while no response carries a memory's content.
func listCited(memories []*apiv1.Memory) []string {
	var out []string
	for _, m := range memories {
		for _, source := range m.GetSources() {
			out = append(out, source.GetMessageId()+"@"+source.GetRevision())
		}
	}
	return out
}

// A deleted source takes the memories citing it from the tenant file's bytes, its WAL's and the bucket's copy before
// the call answers, and a later window that carries the message asks the model nothing. The memory holds the
// sentinel, as a memory may quote what it cites. The file stays open from before the upload until the scans, as a
// window's run in flight holds it, so the memory is in the WAL, never checkpointed into the file, when the delete
// commits.
func TestADeletedSourceTakesItsMemoriesFromTheFileAndTheBucket(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		bucket := t.TempDir()
		h := boot(t, t.TempDir(), bucket)
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Aisha's code is "+sink.Sentinel, nil)...), log)
		_, release, err := h.tenants.Open(ctx, user)
		if err != nil {
			t.Fatal(err)
		}
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		h.land(t)
		path, wal, copied := h.findFiles(bucket)
		checkHolds(t, true, "to begin with", wal, copied)
		deleteSource(t, s, ctx, "m1")
		checkHolds(t, false, "once DeleteSource answers", path, wal, copied)
		if err := release(); err != nil {
			t.Fatal(err)
		}
		checkHolds(t, false, "once the file is closed", path)
		if left := listCiting(t, s, ctx, "m1"); len(left) != 0 {
			t.Errorf("the deleted message is cited by %v, want none", listCited(left))
		}
		checkSummarisedAs(t, s, ctx, makeHistory("Dinner at Rasa at 7?"), 0)
		if used := h.readUsage(t); used != 1 {
			t.Errorf("the Space funded %d messages, want the first window's one", used)
		}
	})
}

// findFiles finds the paths of the test user's tenant file, its WAL, and its copy in bucket.
func (h *host) findFiles(bucket string) (path, wal, copied string) {
	path = store.FormatTenantFilePath(h.dir, user)
	wal, _ = store.ListSideFiles(path)
	return path, wal, filepath.Join(bucket, filepath.FromSlash(replica.FormatTenantKey(user)))
}

// checkHolds fails t unless each of paths holds the sentinel, in any form, if held, or holds none of it if not, when is
// how far the test has got.
func checkHolds(t testing.TB, held bool, when string, paths ...string) {
	for _, p := range paths {
		if form, ok, err := sink.FindSentinelInFile(p); err != nil || ok != held {
			t.Errorf("%s, %s holds the sentinel: %t (%s), %v; want %t", when, p, ok, form, err, held)
		}
	}
}

// An edit keeps the old text's memory, as history, in the tenant file and the bucket's copy, and a delete of the
// message then takes it from the file's bytes, its WAL's and the bucket's copy before the call answers. The old
// memory holds the sentinel, and the file stays open throughout, as in the test above.
func TestADeleteTakesAnEditsOldMemoryFromTheFileAndTheBucket(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		bucket := t.TempDir()
		h := boot(t, t.TempDir(), bucket)
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, slices.Concat(
			openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Aisha's code is "+sink.Sentinel, nil),
			openai.AnswerMemory(t, "Dinner at Rasa at 8?", "Aisha changed her code.", nil))...), log)
		_, release, err := h.tenants.Open(ctx, user)
		if err != nil {
			t.Fatal(err)
		}
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		checkSummarisedAs(t, s, ctx, edit("Dinner at Rasa at 8?", "1759483860000"), 1)
		h.land(t)
		path, wal, copied := h.findFiles(bucket)
		checkHolds(t, true, "once the edit is in the bucket", wal, copied)
		deleteSource(t, s, ctx, "m1")
		checkHolds(t, false, "once DeleteSource answers", path, wal, copied)
		if err := release(); err != nil {
			t.Fatal(err)
		}
		checkHolds(t, false, "once the file is closed", path)
	})
}

// A delete whose WAL a reader holds past the busy timeout, so that it is not truncated, answers Unavailable and logs
// NotScrubbed, and the change stands; once the reader is gone, the delete again truncates the WAL, which then holds
// none of the memory. The file stays open throughout, as in the tests above.
func TestADeleteThatCannotTruncateTheWALAnswersUnavailable(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		bucket := t.TempDir()
		h := boot(t, t.TempDir(), bucket)
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Aisha's code is "+sink.Sentinel, nil)...),
			log)
		_, release, err := h.tenants.Open(ctx, user)
		if err != nil {
			t.Fatal(err)
		}
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		path, wal, _ := h.findFiles(bucket)
		reader, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
		if err != nil {
			t.Fatal(err)
		}
		tx, err := reader.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		var memories int
		if err == nil {
			err = tx.QueryRowContext(ctx, "SELECT count(*) FROM memories").Scan(&memories) // takes its snapshot
		}
		if err != nil {
			t.Fatal(err)
		}
		_, err = s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat, MessageIds: []string{"m1"}})
		if connect.CodeOf(err) != connect.CodeUnavailable || !errors.Is(err, ErrNotScrubbed) {
			t.Fatalf("DeleteSource with a reader on the WAL = %v; want Unavailable, %v", err, ErrNotScrubbed)
		}
		<-log.Watch(sink.FormatLine(slog.LevelError, NotScrubbed))
		if !strings.Contains(log.String(), database.ErrNotTruncated.Error()) {
			t.Error("the checkpoint failure log does not say the delete committed before truncation failed")
		}
		if left := listCiting(t, s, ctx, "m1"); len(left) != 0 {
			t.Errorf("the deleted message is cited by %v, want none: the change stands", listCited(left))
		}
		checkHolds(t, true, "while the reader holds the WAL", wal)
		if err := errors.Join(tx.Rollback(), reader.Close()); err != nil {
			t.Fatal(err)
		}
		deleteSource(t, s, ctx, "m1")
		checkHolds(t, false, "once DeleteSource is retried", path, wal)
		if err := release(); err != nil {
			t.Fatal(err)
		}
	})
}

// unshown passes each request to the model on to next, failing t on one whose body holds the sentinel.
type unshown struct {
	t    testing.TB
	next http.RoundTripper
}

func (u unshown) RoundTrip(req *http.Request) (*http.Response, error) {
	body, err := io.ReadAll(req.Body)
	if err != nil {
		return nil, err
	}
	if form, held := sink.FindSentinel(string(body)); held {
		u.t.Errorf("the model is shown the sentinel (%s) at %s", form, req.URL)
	}
	req.Body = io.NopCloser(bytes.NewReader(body))
	return u.next.RoundTrip(req)
}

// A deleted message a window carries in its context bundle, from a device that has not seen the delete, is not shown
// to the model: the run drops it from the context as from the messages.
func TestADeletedMessageLeavesAWindowsContext(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		s := h.serve(&http.Client{Transport: unshown{t, stub.New(t, answerOneMemory(t)...).Transport}}, log)
		deleteSource(t, s, ctx, "m0")
		req := upload("Dinner at Rasa at 7?", window.WaitMax)
		req.Context = []apiv1server.WindowMessage{{Id: "m0", Sender: aisha,
			SentAt: time.Date(2026, 10, 3, 9, 29, 0, 0, time.UTC),
			Parts:  []apiv1server.WindowPart{{Text: sensitive.NewText("My code is " + sink.Sentinel)}}}}
		req.WindowKey = DeriveKey(req)
		checkSummarisedAs(t, s, ctx, req, 1)
	})
}

// A delete takes only the memories citing what it deletes: a memory one of them superseded, citing none of it, is
// current again, replaced by nothing, and a later window's extraction is shown it.
func TestADeleteMakesWhatItsMemoriesSupersededCurrentAgain(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		const first = "Dinner at Rasa at 7."
		shown := func(body []byte) error {
			if !bytes.Contains(body, []byte(first)) {
				return errors.New("the extraction is not shown the first memory")
			}
			return nil
		}
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", first, nil),
			openai.AnswerMemory(t, "Moved to 8.", "Dinner at Rasa at 8.", nil, "m1"),
			openai.AnswerMemory(t, "Lunch tomorrow?", "Lunch tomorrow.", shown))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax, "m1"), 1)
		checkSummarisedAs(t, s, ctx, upload("Moved to 8.", window.WaitMax, "m2"), 1)
		if replaced := listCiting(t, s, ctx, "m1"); len(replaced) != 1 || replaced[0].GetState() != superseded ||
			len(replaced[0].GetReplacedBy()) != 1 {
			t.Fatalf("m1 is cited by %v; want one memory, superseded by the second window's", replaced)
		}
		deleteSource(t, s, ctx, "m2")
		if got := listCiting(t, s, ctx, "m1"); len(got) != 1 || got[0].GetState() != current ||
			len(got[0].GetReplacedBy()) != 0 {
			t.Errorf("m1 is cited by %v; want one memory, current, replaced by nothing", got)
		}
		checkSummarisedAs(t, s, ctx, upload("Lunch tomorrow?", window.WaitMax, "m3"), 1)
	})
}

// An edit takes only the memories citing the old text out of what is current: a memory one of them superseded, citing
// none of it, is current again, replaced by nothing, and the edit's extraction is shown it.
func TestAnEditMakesWhatItsOldMemoriesSupersededCurrentAgain(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		const first, revision = "Dinner at Rasa at 7.", "1759483860000"
		shown := func(body []byte) error {
			if !bytes.Contains(body, []byte(first)) {
				return errors.New("the extraction is not shown the first memory")
			}
			return nil
		}
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", first, nil),
			openai.AnswerMemory(t, "Moved to 8.", "Dinner at Rasa at 8.", nil, "m1"),
			openai.AnswerMemory(t, "Moved to 9.", "Dinner at Rasa at 9.", shown))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax, "m1"), 1)
		checkSummarisedAs(t, s, ctx, upload("Moved to 8.", window.WaitMax, "m2"), 1)
		checkSummarisedAs(t, s, ctx, edit("Moved to 9.", revision, "m2"), 1)
		if got := listCiting(t, s, ctx, "m1"); len(got) != 1 || got[0].GetState() != current ||
			len(got[0].GetReplacedBy()) != 0 {
			t.Errorf("m1 is cited by %v; want one memory, current, replaced by nothing", got)
		}
		got, want := listStates(t, s, ctx, "m2"), map[string]apiv1.MemoryState{"m2@": invalidated, "m2@" + revision: current}
		if !maps.Equal(got, want) {
			t.Errorf("m2's memories, by what they cite, are %v; want %v", got, want)
		}
	})
}

// A memory an edit invalidated keeps what superseded it, shown as superseded by it, and stays inactive: once that is
// deleted, it is not current again, but invalidated. A delete of the edited message takes it with the edit's.
func TestAMemoryAnEditInvalidatedStaysSoPastADelete(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		const revision = "1759483860000"
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Dinner at Rasa at 7.", nil),
			openai.AnswerMemory(t, "Moved to 8.", "Dinner at Rasa at 8.", nil, "m1"),
			openai.AnswerMemory(t, "Dinner at Rasa at 7:30?", "Dinner at Rasa at 7:30.", nil))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax, "m1"), 1)
		checkSummarisedAs(t, s, ctx, upload("Moved to 8.", window.WaitMax, "m2"), 1)
		checkSummarisedAs(t, s, ctx, edit("Dinner at Rasa at 7:30?", revision, "m1"), 1)
		got, want := listStates(t, s, ctx, "m1"), map[string]apiv1.MemoryState{"m1@": superseded, "m1@" + revision: current}
		if !maps.Equal(got, want) {
			t.Errorf("once m1 is edited, its memories, by what they cite, are %v; want %v", got, want)
		}
		later := listCiting(t, s, ctx, "m2")
		for _, m := range listCiting(t, s, ctx, "m1") {
			if m.GetState() == superseded && (len(later) != 1 ||
				!slices.Equal(m.GetReplacedBy(), []string{later[0].GetId()})) {
				t.Errorf("m1's old memory is replaced by %v; want m2's memory, %v", m.GetReplacedBy(), later)
			}
		}
		deleteSource(t, s, ctx, "m2")
		got, want = listStates(t, s, ctx, "m1"), map[string]apiv1.MemoryState{"m1@": invalidated, "m1@" + revision: current}
		if !maps.Equal(got, want) {
			t.Errorf("once m2 is deleted, m1's memories, by what they cite, are %v; want %v", got, want)
		}
		deleteSource(t, s, ctx, "m1")
		if left := listCiting(t, s, ctx, "m1"); len(left) != 0 {
			t.Errorf("the deleted message is cited by %v, want none: the old text's memory too", listCited(left))
		}
	})
}

// A delete that commits while a window citing the message is with the model leaves no memory of it: the window drops
// the memory as it commits. The model answers only once the delete has answered.
func TestADeleteRacingAWindowLeavesNoMemoryOfIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		open := make(chan struct{})
		s := h.serve(&http.Client{Transport: late{stub.New(t, answerOneMemory(t)...).Transport, open, nil}}, log)
		var uploads sync.WaitGroup
		uploads.Go(func() { checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 0) })
		synctest.Wait() // the run has read the file, and waits for the model
		deleteSource(t, s, ctx, "m1")
		close(open)
		uploads.Wait()
		if left := listCiting(t, s, ctx, "m1"); len(left) != 0 {
			t.Errorf("the deleted message is cited by %v, want none", listCited(left))
		}
	})
}

// A window whose memory supersedes a prior memory that a delete took while the model ran leaves that memory out: the
// model wrote it having read the prior, which may quote the deleted message. The model answers only once the delete
// has answered.
func TestAMemorySupersedingOneDeletedMeanwhileIsLeftOut(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		first := h.serve(stub.New(t, openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Dinner at Rasa at 7.", nil)...), log)
		checkSummarisedAs(t, first, ctx, upload("Dinner at Rasa at 7?", window.WaitMax, "m1"), 1)
		open := make(chan struct{})
		extraction := func(body []byte) bool { return bytes.Contains(body, []byte("sourceRefIds")) } // its output schema
		s := h.serve(&http.Client{Transport: late{
			stub.New(t, openai.AnswerMemory(t, "Moved to 8.", "Dinner at Rasa at 8.", nil, "m1")...).Transport, open, extraction,
		}}, log)
		var uploads sync.WaitGroup
		uploads.Go(func() { checkSummarisedAs(t, s, ctx, upload("Moved to 8.", window.WaitMax, "m2"), 0) })
		synctest.Wait() // the run has shown the model the first memory, and waits for the extraction
		deleteSource(t, s, ctx, "m1")
		close(open)
		uploads.Wait()
		if left := listCiting(t, s, ctx, "m2"); len(left) != 0 {
			t.Errorf("m2 is cited by %v, want none", listCited(left))
		}
	})
}

// An edit invalidates the memories citing the message's old text before extraction, so the model is not shown them,
// and makes them again from the new text; the old ones stay, as history, no longer current (ME-3). A window at the old
// revision, from a device that has not seen the edit, then asks the model nothing and counts nothing.
func TestAnEditMakesItsMemoriesAgainFromTheNewText(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		const old, edited, revision = "Aisha invited Daniel to Rasa at 7.", "Aisha invited Daniel to Rasa at 8.",
			"1759483860000"
		unshown := func(body []byte) error {
			if bytes.Contains(body, []byte(old)) {
				return errors.New("the extraction is shown the old text's memory")
			}
			return nil
		}
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", old, nil),
			openai.AnswerMemory(t, "Dinner at Rasa at 8?", edited, unshown))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		checkSummarisedAs(t, s, ctx, edit("Dinner at Rasa at 8?", revision), 1)
		checkSummarisedAs(t, s, ctx, makeHistory("Dinner at Rasa at 7?"), 0)
		got := listStates(t, s, ctx, "m1")
		if want := map[string]apiv1.MemoryState{"m1@": invalidated, "m1@" + revision: current}; !maps.Equal(got, want) {
			t.Errorf("m1's memories, by what they cite, are %v; want %v: the old text's kept, the edit's current", got,
				want)
		}
		if used := h.readUsage(t); used != 2 {
			t.Errorf("the Space funded %d messages, want the window's and the edit's", used)
		}
	})
}

// Remember asks the model to keep a message a window processed already, and answers what it made; asked again, it
// answers the same memory without the model; once that memory is deleted (Undo), it asks the model again. Its
// message is counted once.
func TestRememberKeepsAMessageOnceUntilItsMemoryIsDeleted(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		const kept = "Daniel is to book Rasa for 7."
		remembering := func(body []byte) error {
			if !bytes.Contains(body, []byte(`\"remember\":\"s1\"`)) {
				return errors.New("an extraction asked to remember nothing")
			}
			return nil
		}
		s := h.serve(stub.New(t, slices.Concat(answerOneMemory(t), openai.AnswerMemory(t, "Dinner at Rasa at 7?", kept, remembering),
			openai.AnswerMemory(t, "Dinner at Rasa at 7?", kept, remembering))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		w := upload("Dinner at Rasa at 7?", 0)
		req := apiv1server.RememberRequest{ChatKey: chat, Message: w.Messages[0], Participants: w.Participants,
			Self: w.Self}
		first, err := s.Remember(ctx, req)
		if err != nil || !slices.Equal(listCited(first.GetMemories()), []string{"m1@"}) {
			t.Fatalf("Remember = %v, %v; want the memory it was asked for", first, err)
		}
		again, err := s.Remember(ctx, req)
		if err != nil || len(again.GetMemories()) != 1 || again.GetMemories()[0].GetId() != first.GetMemories()[0].GetId() {
			t.Errorf("Remember again = %v, %v; want the same memory, %s", again, err, first.GetMemories()[0].GetId())
		}
		if _, err := NewMemories(s).Delete(ctx, apiv1server.MemoryServiceDeleteRequest{
			Id: first.GetMemories()[0].GetId(),
		}); err != nil {
			t.Fatal(err)
		}
		undone, err := s.Remember(ctx, req)
		if err != nil || !slices.Equal(listCited(undone.GetMemories()), []string{"m1@"}) ||
			undone.GetMemories()[0].GetId() == first.GetMemories()[0].GetId() {
			t.Errorf("Remember after Undo = %v, %v; want a memory made again", undone, err)
		}
		if got := listCited(listCiting(t, s, ctx, "m1")); len(got) != 2 {
			t.Errorf("m1 is cited by %v; want the window's memory and Remember's", got)
		}
		if used := h.readUsage(t); used != 2 {
			t.Errorf("the Space funded %d messages, want the window's and Remember's, each once", used)
		}
	})
}

// A Remember of a message at an earlier revision than one processed, from a device that has not seen the edit, asks
// the model nothing and makes no memory of the old text, as a window of it would.
func TestARememberOfAnEditedMessagesOldTextMakesNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		const revision = "1759483860000"
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Dinner at 7.", nil),
			openai.AnswerMemory(t, "Dinner at Rasa at 8?", "Dinner at 8.", nil))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		checkSummarisedAs(t, s, ctx, edit("Dinner at Rasa at 8?", revision), 1)
		w := upload("Dinner at Rasa at 7?", 0)
		res, err := s.Remember(ctx, apiv1server.RememberRequest{ChatKey: chat, Message: w.Messages[0],
			Participants: w.Participants, Self: w.Self})
		if err != nil || len(res.GetMemories()) != 0 {
			t.Errorf("Remember of the old text = %v, %v; want no memory", res, err)
		}
		got := listStates(t, s, ctx, "m1")
		if want := map[string]apiv1.MemoryState{"m1@": invalidated, "m1@" + revision: current}; !maps.Equal(got, want) {
			t.Errorf("m1's memories, by what they cite, are %v; want %v: the edit's alone current", got, want)
		}
	})
}

// A Remember whose run made no memory, because the model kept nothing, answers none when asked again, without the
// model, and counts its message once.
func TestARememberThatKeptNothingAsksTheModelOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, openai.AnswerMemory(t, "", "", nil)...), log)
		w := upload("Ok.", 0)
		req := apiv1server.RememberRequest{ChatKey: chat, Message: w.Messages[0], Participants: w.Participants,
			Self: w.Self}
		for i := range 3 {
			if res, err := s.Remember(ctx, req); err != nil || len(res.GetMemories()) != 0 {
				t.Fatalf("Remember %d = %v, %v; want no memory", i+1, res, err)
			}
		}
		if used := h.readUsage(t); used != 1 {
			t.Errorf("the Space funded %d messages, want the one remembered, once", used)
		}
	})
}

// List pages through a chat's memories, newest first, and ClearMemories deletes every one of them.
func TestListPagesThroughAChatsMemoriesUntilTheyAreCleared(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", "Dinner at Rasa.", nil),
			openai.AnswerMemory(t, "Lunch tomorrow?", "Lunch tomorrow.", nil))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax, "m1"), 1)
		time.Sleep(time.Second) // a later window, so a later memory
		checkSummarisedAs(t, s, ctx, upload("Lunch tomorrow?", window.WaitMax, "m2"), 1)
		var pages [][]string
		var after apiv1server.MemoryCursor
		for range 3 {
			res, err := NewMemories(s).List(ctx, apiv1server.MemoryServiceListRequest{ChatKey: chat, After: after,
				Limit: 1})
			if err != nil {
				t.Fatal(err)
			}
			pages = append(pages, listCited(res.GetMemories()))
			if last := res.GetMemories(); len(last) > 0 {
				after = apiv1server.MemoryCursor{CreatedAt: last[0].GetCreatedAt().AsTime(), Id: last[0].GetId()}
			}
		}
		if want := [][]string{{"m2@"}, {"m1@"}, nil}; !slices.EqualFunc(pages, want,
			slices.Equal[[]string]) {
			t.Errorf("List's pages of one are %q, want %q", pages, want)
		}
		if _, err := s.ClearMemories(ctx, apiv1server.ClearMemoriesRequest{ChatKey: chat}); err != nil {
			t.Fatal(err)
		}
		res, err := NewMemories(s).List(ctx, apiv1server.MemoryServiceListRequest{ChatKey: chat, Limit: 10})
		if err != nil || len(res.GetMemories()) != 0 {
			t.Errorf("List after ClearMemories = %v, %v; want no memory", res, err)
		}
	})
}
