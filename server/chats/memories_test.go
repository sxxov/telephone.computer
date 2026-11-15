package chats_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/chats"
	"telephone.computer/server/llm"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

// makes is what the model is asked, once, for a window whose messages say said: the query's embedding, an extraction
// that writes one memory, content, of the window's first message, that memory's embedding, and the replyability. The
// extraction is told apart from another window's by holding said, and passes check too unless it is nil; the other
// three calls are alike for every window, and take any window's.
func makes(t testing.TB, said, content string, check func(body []byte) error) []httpstub.Exchange {
	answer, err := json.Marshal(map[string]any{"memories": []any{map[string]any{
		"content": content, "sourceRefIds": []string{"s1"}, "speakerRef": "p1", "subjectRef": nil,
		"supersedesIds": []string{}, "calendar": []any{},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	other := func(_ http.Header, body []byte) error {
		if bytes.Contains(body, []byte("sourceRefIds")) {
			return errors.New("an extraction")
		}
		return nil
	}
	extraction := func(_ http.Header, body []byte) error {
		if !bytes.Contains(body, []byte("sourceRefIds")) || !bytes.Contains(body, []byte(said)) {
			return errors.New("another task, or another window's extraction")
		}
		if check != nil {
			return check(body)
		}
		return nil
	}
	vector := httpstub.Embeddings(t, embedModel, 1, llm.EmbeddingDims)
	return []httpstub.Exchange{
		httpstub.Checked(http.MethodPost, httpstub.EmbeddingsURL, other, vector),
		httpstub.Checked(http.MethodPost, httpstub.ResponsesURL, extraction, httpstub.Answer(t, luna, string(answer))),
		httpstub.Checked(http.MethodPost, httpstub.EmbeddingsURL, other, vector),
		httpstub.Checked(http.MethodPost, httpstub.ResponsesURL, other, httpstub.Answer(t, luna, replyable)),
	}
}

// edit is the test window of text as an edit cuts it, its message at revision.
func edit(text, revision string) apiv1server.UploadWindowRequest {
	req := upload(text, window.WaitMax)
	req.Kind, req.Messages[0].Revision = apiv1.WindowKind_WINDOW_KIND_EDIT, revision
	req.WindowKey = chats.Key(req)
	return req
}

// history is the test window of text as the memory import cuts it.
func history(text string) apiv1server.UploadWindowRequest {
	req := upload(text, window.WaitMax)
	req.Kind = apiv1.WindowKind_WINDOW_KIND_HISTORY
	req.WindowKey = chats.Key(req)
	return req
}

// summarisedAs fails t unless uploading req answers a summary of memories memories.
func summarisedAs(t testing.TB, s *chats.Service, ctx context.Context, req apiv1server.UploadWindowRequest,
	memories uint32,
) {
	if res, err := s.UploadWindow(ctx, req); err != nil || res.GetSummary().GetMemories() != memories {
		t.Fatalf("UploadWindow = %v, %v; want a summary of %d memories", res, err, memories)
	}
}

// citing is the test user's memories of the test chat citing message id, through MemoryService.
func citing(t testing.TB, s *chats.Service, ctx context.Context, id string) []*apiv1.Memory {
	res, err := s.Memories().BySources(ctx, apiv1server.BySourcesRequest{ChatKey: chat, MessageIds: []string{id}})
	if err != nil {
		t.Fatal(err)
	}
	return res.GetMemories()
}

// cited are the messages the memories cite, each as its id@revision, in order: what tells the tests' memories apart
// while no response carries a memory's content.
func cited(memories []*apiv1.Memory) []string {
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
		log := logtest.New(t)
		bucket := t.TempDir()
		h := boot(t, t.TempDir(), bucket)
		ctx := h.signedIn(t)
		s := h.serve(httpstub.New(t, makes(t, "Dinner at Rasa at 7?", "Aisha's code is "+logtest.Sentinel, nil)...), log)
		_, release, err := h.tenants.Open(ctx, user)
		if err != nil {
			t.Fatal(err)
		}
		summarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		h.land(t)
		path := store.TenantPath(h.dir, user)
		wal, _ := store.SideFiles(path)
		copied := filepath.Join(bucket, filepath.FromSlash(replica.TenantKey(user)))
		for _, p := range []string{wal, copied} {
			if _, held, err := logtest.FileHolds(p); err != nil || !held {
				t.Fatalf("%s holds none of the memory to begin with (%v)", p, err)
			}
		}
		if _, err := s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat, MessageIds: []string{"m1"}}); err != nil {
			t.Fatal(err)
		}
		for _, p := range []string{path, wal, copied} {
			if form, held, err := logtest.FileHolds(p); err != nil || held {
				t.Errorf("once DeleteSource answers, %s holds the memory (%s), %v", p, form, err)
			}
		}
		if err := release(); err != nil {
			t.Fatal(err)
		}
		if form, held, err := logtest.FileHolds(path); err != nil || held {
			t.Errorf("once the file is closed, it holds the memory (%s), %v", form, err)
		}
		if left := citing(t, s, ctx, "m1"); len(left) != 0 {
			t.Errorf("the deleted message is cited by %v, want none", cited(left))
		}
		summarisedAs(t, s, ctx, history("Dinner at Rasa at 7?"), 0)
		if used := h.usage(t); used != 1 {
			t.Errorf("the Space funded %d messages, want the first window's one", used)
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
	if form, held := logtest.Holds(string(body)); held {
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
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		s := h.serve(&http.Client{Transport: unshown{t, httpstub.New(t, made(t)...).Transport}}, log)
		if _, err := s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat, MessageIds: []string{"m0"}}); err != nil {
			t.Fatal(err)
		}
		req := upload("Dinner at Rasa at 7?", window.WaitMax)
		req.Context = []apiv1server.WindowMessage{{Id: "m0", Sender: aisha,
			SentAt: time.Date(2026, 10, 3, 9, 29, 0, 0, time.UTC),
			Parts:  []apiv1server.WindowPart{{Text: sensitive.NewText("My code is " + logtest.Sentinel)}}}}
		req.WindowKey = chats.Key(req)
		summarisedAs(t, s, ctx, req, 1)
	})
}

// A delete that commits while a window citing the message is with the model leaves no memory of it: the window drops
// the memory as it commits. The model answers only once the delete has answered.
func TestADeleteRacingAWindowLeavesNoMemoryOfIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		open := make(chan struct{})
		s := h.serve(&http.Client{Transport: late{httpstub.New(t, made(t)...).Transport, open}}, log)
		var uploads sync.WaitGroup
		uploads.Go(func() { summarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 0) })
		synctest.Wait() // the run has read the file, and waits for the model
		if _, err := s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat, MessageIds: []string{"m1"}}); err != nil {
			t.Fatal(err)
		}
		close(open)
		uploads.Wait()
		if left := citing(t, s, ctx, "m1"); len(left) != 0 {
			t.Errorf("the deleted message is cited by %v, want none", cited(left))
		}
	})
}

// An edit invalidates the memories citing the message's old text before extraction, so the model is not shown them,
// and makes them again from the new text; the old ones stay, as history, no longer current (ME-3). A window at the old
// revision, from a device that has not seen the edit, then asks the model nothing and counts nothing.
func TestAnEditMakesItsMemoriesAgainFromTheNewText(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		const old, edited, revision = "Aisha invited Daniel to Rasa at 7.", "Aisha invited Daniel to Rasa at 8.",
			"1759483860000"
		unshown := func(body []byte) error {
			if bytes.Contains(body, []byte(old)) {
				return errors.New("the extraction is shown the old text's memory")
			}
			return nil
		}
		s := h.serve(httpstub.New(t, slices.Concat(makes(t, "Dinner at Rasa at 7?", old, nil),
			makes(t, "Dinner at Rasa at 8?", edited, unshown))...), log)
		summarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		summarisedAs(t, s, ctx, edit("Dinner at Rasa at 8?", revision), 1)
		summarisedAs(t, s, ctx, history("Dinner at Rasa at 7?"), 0)
		current := map[string]bool{}
		for _, m := range citing(t, s, ctx, "m1") {
			current[strings.Join(cited([]*apiv1.Memory{m}), " ")] = m.GetCurrent()
		}
		if want := map[string]bool{"m1@": false, "m1@" + revision: true}; !maps.Equal(current, want) {
			t.Errorf("m1's memories, by what they cite, are current %v; want %v: the old text's kept, the edit's current",
				current, want)
		}
		if used := h.usage(t); used != 2 {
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
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		const kept = "Daniel is to book Rasa for 7."
		remembering := func(body []byte) error {
			if !bytes.Contains(body, []byte(`\"remember\":\"s1\"`)) {
				return errors.New("an extraction asked to remember nothing")
			}
			return nil
		}
		s := h.serve(httpstub.New(t, slices.Concat(made(t), makes(t, "Dinner at Rasa at 7?", kept, remembering),
			makes(t, "Dinner at Rasa at 7?", kept, remembering))...), log)
		summarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		w := upload("Dinner at Rasa at 7?", 0)
		req := apiv1server.RememberRequest{ChatKey: chat, Message: w.Messages[0], Participants: w.Participants,
			Self: w.Self}
		first, err := s.Remember(ctx, req)
		if err != nil || !slices.Equal(cited(first.GetMemories()), []string{"m1@"}) {
			t.Fatalf("Remember = %v, %v; want the memory it was asked for", first, err)
		}
		again, err := s.Remember(ctx, req)
		if err != nil || len(again.GetMemories()) != 1 || again.GetMemories()[0].GetId() != first.GetMemories()[0].GetId() {
			t.Errorf("Remember again = %v, %v; want the same memory, %s", again, err, first.GetMemories()[0].GetId())
		}
		if _, err := s.Memories().Delete(ctx, apiv1server.MemoryServiceDeleteRequest{
			Id: first.GetMemories()[0].GetId(),
		}); err != nil {
			t.Fatal(err)
		}
		undone, err := s.Remember(ctx, req)
		if err != nil || !slices.Equal(cited(undone.GetMemories()), []string{"m1@"}) ||
			undone.GetMemories()[0].GetId() == first.GetMemories()[0].GetId() {
			t.Errorf("Remember after Undo = %v, %v; want a memory made again", undone, err)
		}
		if got := cited(citing(t, s, ctx, "m1")); len(got) != 2 {
			t.Errorf("m1 is cited by %v; want the window's memory and Remember's", got)
		}
		if used := h.usage(t); used != 2 {
			t.Errorf("the Space funded %d messages, want the window's and Remember's, each once", used)
		}
	})
}

// A Remember of a message at an earlier revision than one processed, from a device that has not seen the edit, asks
// the model nothing and makes no memory of the old text, as a window of it would.
func TestARememberOfAnEditedMessagesOldTextMakesNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		const revision = "1759483860000"
		s := h.serve(httpstub.New(t, slices.Concat(makes(t, "Dinner at Rasa at 7?", "Dinner at 7.", nil),
			makes(t, "Dinner at Rasa at 8?", "Dinner at 8.", nil))...), log)
		summarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 1)
		summarisedAs(t, s, ctx, edit("Dinner at Rasa at 8?", revision), 1)
		w := upload("Dinner at Rasa at 7?", 0)
		res, err := s.Remember(ctx, apiv1server.RememberRequest{ChatKey: chat, Message: w.Messages[0],
			Participants: w.Participants, Self: w.Self})
		if err != nil || len(res.GetMemories()) != 0 {
			t.Errorf("Remember of the old text = %v, %v; want no memory", res, err)
		}
		current := map[string]bool{}
		for _, m := range citing(t, s, ctx, "m1") {
			current[strings.Join(cited([]*apiv1.Memory{m}), " ")] = m.GetCurrent()
		}
		if want := map[string]bool{"m1@": false, "m1@" + revision: true}; !maps.Equal(current, want) {
			t.Errorf("m1's memories, by what they cite, are current %v; want %v: the edit's alone current", current, want)
		}
	})
}

// keepsNothing is what the model is asked, once, for a window it finds nothing in to keep: the query's embedding, an
// extraction that writes no memory, and the replyability.
func keepsNothing(t testing.TB) []httpstub.Exchange {
	extracts := func(want bool) func(http.Header, []byte) error {
		return func(_ http.Header, body []byte) error {
			if bytes.Contains(body, []byte("sourceRefIds")) != want {
				return errors.New("another task's request")
			}
			return nil
		}
	}
	return []httpstub.Exchange{
		httpstub.Checked(http.MethodPost, httpstub.EmbeddingsURL, extracts(false),
			httpstub.Embeddings(t, embedModel, 1, llm.EmbeddingDims)),
		httpstub.Checked(http.MethodPost, httpstub.ResponsesURL, extracts(true),
			httpstub.Answer(t, luna, `{"memories":[]}`)),
		httpstub.Checked(http.MethodPost, httpstub.ResponsesURL, extracts(false), httpstub.Answer(t, luna, replyable)),
	}
}

// A Remember whose run made no memory, because the model kept nothing, answers none when asked again, without the
// model, and counts its message once.
func TestARememberThatKeptNothingAsksTheModelOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		s := h.serve(httpstub.New(t, keepsNothing(t)...), log)
		w := upload("Ok.", 0)
		req := apiv1server.RememberRequest{ChatKey: chat, Message: w.Messages[0], Participants: w.Participants,
			Self: w.Self}
		for i := range 3 {
			if res, err := s.Remember(ctx, req); err != nil || len(res.GetMemories()) != 0 {
				t.Fatalf("Remember %d = %v, %v; want no memory", i+1, res, err)
			}
		}
		if used := h.usage(t); used != 1 {
			t.Errorf("the Space funded %d messages, want the one remembered, once", used)
		}
	})
}

// List pages through a chat's memories, newest first, and ClearMemories deletes every one of them.
func TestListPagesThroughAChatsMemoriesUntilTheyAreCleared(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signedIn(t)
		s := h.serve(httpstub.New(t, slices.Concat(makes(t, "Dinner at Rasa at 7?", "Dinner at Rasa.", nil),
			makes(t, "Lunch tomorrow?", "Lunch tomorrow.", nil))...), log)
		summarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax, "m1"), 1)
		time.Sleep(time.Second) // a later window, so a later memory
		summarisedAs(t, s, ctx, upload("Lunch tomorrow?", window.WaitMax, "m2"), 1)
		var pages [][]string
		var after apiv1server.MemoryCursor
		for range 3 {
			res, err := s.Memories().List(ctx, apiv1server.MemoryServiceListRequest{ChatKey: chat, After: after,
				Limit: 1})
			if err != nil {
				t.Fatal(err)
			}
			pages = append(pages, cited(res.GetMemories()))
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
		res, err := s.Memories().List(ctx, apiv1server.MemoryServiceListRequest{ChatKey: chat, Limit: 10})
		if err != nil || len(res.GetMemories()) != 0 {
			t.Errorf("List after ClearMemories = %v, %v; want no memory", res, err)
		}
	})
}
