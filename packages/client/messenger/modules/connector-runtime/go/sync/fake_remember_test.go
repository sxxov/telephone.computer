package sync

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	stdsync "sync"

	"telephone.computer/connector-runtime/localmatrix"
)

// fakeRemember is one Remember this request the fake API lists until a
// window is enqueued for it.
type fakeRemember struct {
	id, chatKey, messageID string
	enqueued               bool
}

// rememberFake is the fake API's Remember this side (P3-18): the requests it
// lists, the answers it is told to give, and the gates that hold its list
// answers and its job workers.
type rememberFake struct {
	requests []*fakeRemember
	// refusal maps a request id to the kind the windows route answers it with.
	refusal map[string]string
	// listKind, when set, is the kind of every list answer: one the device cannot read.
	listKind string
	// listGate, when set, holds every list answer until it is closed;
	// listStarted is signalled as each one arrives.
	listGate    chan struct{}
	listStarted chan struct{}
	// lockGate and lockStarted do the same for requests for an upload lock.
	lockGate    chan struct{}
	lockStarted chan struct{}
	// gated holds the workers of jobs of these kinds until jobGate is
	// closed; heldJobs names each job's kind as its worker is held.
	gated    map[string]bool
	jobGate  chan struct{}
	heldJobs chan string
	// failures are the error codes the next remember jobs' workers answer with, in order.
	failures []string
	// windows holds the body of every windows request.
	windows []map[string]any
}

var refusalStatus = map[string]int{"remember_unavailable": 409, "not_entitled": 403, "capacity_exhausted": 503}

// addRemember lists a request for a message of chat.
func (f *fakeAPI) addRemember(id string, chat localmatrix.ChatScope, messageID string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.remember.requests = append(f.remember.requests, &fakeRemember{id: id, chatKey: chat.Key(), messageID: messageID})
}

// addRememberFor lists a request for a chat key the device may not have.
func (f *fakeAPI) addRememberFor(id, chatKey, messageID string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.remember.requests = append(f.remember.requests, &fakeRemember{id: id, chatKey: chatKey, messageID: messageID})
}

// refuse makes the windows route answer a request with kind; "" ends it.
func (f *fakeAPI) refuse(id, kind string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.remember.refusal == nil {
		f.remember.refusal = map[string]string{}
	}
	f.remember.refusal[id] = kind
}

// gateJobs holds the workers of jobs of the kinds until the returned release is called.
func (f *fakeAPI) gateJobs(kinds ...string) (release func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.remember.gated = map[string]bool{}
	for _, kind := range kinds {
		f.remember.gated[kind] = true
	}
	gate, once := make(chan struct{}), stdsync.Once{}
	f.remember.jobGate, f.remember.heldJobs = gate, make(chan string, 16)
	return func() { once.Do(func() { close(gate) }) }
}

// failRemember makes the next remember job's worker answer with an error frame.
func (f *fakeAPI) failRemember(code string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.remember.failures = append(f.remember.failures, code)
}

// heldRequest holds a list request or an upload lock request as the gates
// say; it reports whether the request ended meanwhile.
func (f *fakeAPI) heldRequest(r *http.Request) bool {
	var gate, started chan struct{}
	f.mu.Lock()
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/v2/memories/remember":
		gate, started = f.remember.listGate, f.remember.listStarted
	case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/upload-lock"):
		gate, started = f.remember.lockGate, f.remember.lockStarted
	}
	f.mu.Unlock()
	if gate == nil {
		return false
	}
	signal(started)
	select {
	case <-gate:
		return false
	case <-r.Context().Done():
		return true
	}
}

// rememberList answers `GET /v2/memories/remember`: the requests no window
// was enqueued for, oldest first, at most 32.
func (f *fakeAPI) rememberList(w http.ResponseWriter) {
	if f.remember.listKind != "" {
		f.answer(w, 500, map[string]any{"kind": f.remember.listKind})
		return
	}
	items := []map[string]any{}
	for _, request := range f.remember.requests {
		if !request.enqueued && len(items) < 32 {
			items = append(items, map[string]any{"requestId": request.id, "chatKey": request.chatKey,
				"sourceMessageId": request.messageID})
		}
	}
	f.answer(w, 200, map[string]any{"kind": "requests", "items": items})
}

// enqueueWindow answers `POST /v2/chats/{chatKey}/windows`: a live window,
// or a remember window when the body names a request.
func (f *fakeAPI) enqueueWindow(w http.ResponseWriter, key string, body map[string]any) {
	f.remember.windows = append(f.remember.windows, body)
	id, remember := body["rememberRequestId"].(string)
	if !remember {
		f.enqueue(w, key, "window", []descriptor{decodeDescriptor(body)}, fmt.Sprint(body["digest"]))
		return
	}
	if kind := f.remember.refusal[id]; kind != "" {
		f.answer(w, refusalStatus[kind], map[string]any{"kind": kind})
		return
	}
	var request *fakeRemember
	for _, listed := range f.remember.requests {
		if listed.id == id && listed.chatKey == key {
			request = listed
		}
	}
	switch {
	case request == nil:
		f.answer(w, 409, map[string]any{"kind": "remember_unavailable"})
	case !f.holds(key):
		f.answer(w, 409, map[string]any{"kind": "upload_lock_required"})
	default:
		// A job is one request's one window, so a changed window is a new job.
		f.enqueue(w, key, "remember", []descriptor{decodeDescriptor(body)}, id+fmt.Sprint(body["digest"]))
		request.enqueued = true
	}
}

// holdJob holds the worker of a gated job until the gate opens.
func (f *fakeAPI) holdJob(ctx context.Context, job *fakeJob) error {
	f.mu.Lock()
	gate, held, report := f.remember.jobGate, f.remember.gated[job.kind], f.remember.heldJobs
	f.mu.Unlock()
	if gate == nil || !held {
		return nil
	}
	select {
	case report <- job.kind:
	default:
	}
	select {
	case <-gate:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// takeRememberFailure is the error code a remember job's worker answers with, if one is scripted.
func (f *fakeAPI) takeRememberFailure(job *fakeJob) string {
	if job.kind != "remember" {
		return ""
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.remember.failures) == 0 {
		return ""
	}
	code := f.remember.failures[0]
	f.remember.failures = f.remember.failures[1:]
	return code
}

// rememberJob is a snapshot of a remember job: each streamed window's
// events as kind:text, and whether the worker finished it.
type rememberJob struct {
	ID       string
	Finished bool
	Windows  [][]string
}

// rememberJobs are the remember jobs the API enqueued, in job order.
func (f *fakeAPI) rememberJobs() []rememberJob {
	f.mu.Lock()
	defer f.mu.Unlock()
	jobs := []rememberJob{}
	for id, job := range f.jobs {
		if job.kind != "remember" {
			continue
		}
		view := rememberJob{ID: id, Finished: job.finished}
		for _, events := range job.received {
			view.Windows = append(view.Windows, eventTexts(events))
		}
		jobs = append(jobs, view)
	}
	sort.Slice(jobs, func(a, b int) bool { return jobs[a].ID < jobs[b].ID })
	return jobs
}

// windowPosts counts the windows requests that named a remember request and those that did not.
func (f *fakeAPI) windowPosts() (remember, live int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, body := range f.remember.windows {
		if _, named := body["rememberRequestId"]; named {
			remember++
		} else {
			live++
		}
	}
	return remember, live
}
