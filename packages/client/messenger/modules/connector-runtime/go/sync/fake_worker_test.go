package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// stream is the fake job socket: only a ticket opens it, and its scripted
// worker asks for the job's windows as the real worker does.
func (f *fakeAPI) stream(w http.ResponseWriter, r *http.Request, id string) {
	if r.Header.Get("Cookie") != "" || r.URL.RawQuery != "" {
		f.answer(w, 400, map[string]any{"kind": "invalid_request"})
		return
	}
	ticket := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	f.mu.Lock()
	issuedFor := f.tickets[ticket]
	delete(f.tickets, ticket)
	job := f.jobs[id]
	query := f.contextQuery
	f.mu.Unlock()
	if issuedFor != id || job == nil {
		f.answer(w, 403, map[string]any{"kind": "invalid_ticket"})
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(4 << 20)
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if f.spendRefused(job) {
		f.refusedRun(ctx, conn, job)
		return
	}
	if err := f.work(ctx, conn, job, query); err != nil {
		// A worker that ends after its test has no test to log to: its error is kept, and the
		// test's cleanup reports it while the test still exists.
		f.mu.Lock()
		f.workerErrors = append(f.workerErrors, err.Error())
		f.mu.Unlock()
		return
	}
	f.mu.Lock()
	job.finished = true
	f.mu.Unlock()
	_ = conn.Write(ctx, websocket.MessageText, []byte(`{"kind":"done","summary":{"processedCount":1}}`))
	_ = conn.Close(websocket.StatusNormalClosure, "")
}

// spendRetry is the delay after which the API runs a job again that OpenAI refused for its spend limit (C143).
const spendRetry = 30 * time.Second

// spendRefused says whether OpenAI refuses this run of the job, and counts the refusal.
func (f *fakeAPI) spendRefused(job *fakeJob) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.spendRefusals == 0 {
		return false
	}
	f.spendRefusals--
	f.spendRuns++
	// The worker reports the refusal before it closes the socket: the job is back in the queue, waiting.
	job.deferredUntil = f.clock.Now().Add(spendRetry)
	return true
}

// refusedRun is a worker whose first model call OpenAI refuses for its spend limit: it reads the window, puts the
// job back to wait and closes the socket 1013 (try again later), as the production worker does.
func (f *fakeAPI) refusedRun(ctx context.Context, conn *websocket.Conn, job *fakeJob) {
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"kind":"ready"}`)); err == nil && len(job.windows) > 0 {
		_, _, _ = f.readWindow(ctx, conn, job.windows[0])
	}
	_ = conn.Close(websocket.StatusTryAgainLater, "")
}

func (f *fakeAPI) work(ctx context.Context, conn *websocket.Conn, job *fakeJob, query json.RawMessage) error {
	f.mu.Lock()
	silent := f.silentWorker
	f.mu.Unlock()
	if silent {
		// A worker that sends nothing, as a socket the phone's network dropped does.
		<-ctx.Done()
		return ctx.Err()
	}
	if job.target != nil {
		return f.workTarget(ctx, conn, job)
	}
	if err := f.holdJob(ctx, job); err != nil {
		return err
	}
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"kind":"ready"}`)); err != nil {
		return err
	}
	for index, want := range job.windows {
		if job.kind == "history" {
			if f.beforeWindow != nil {
				f.beforeWindow(index)
			}
			ask, _ := json.Marshal(map[string]any{"kind": "next_window", "windowIndex": index, "fromSeq": want.FromSeq,
				"throughSeq": want.ThroughSeq, "messageCount": want.MessageCount, "digest": want.Digest})
			if err := conn.Write(ctx, websocket.MessageText, ask); err != nil {
				return err
			}
		}
		events, unavailable, err := f.readWindow(ctx, conn, want)
		if err != nil {
			return err
		}
		f.mu.Lock()
		if unavailable {
			job.unavailable++
		} else {
			job.received = append(job.received, events)
		}
		f.mu.Unlock()
	}
	if code := f.takeRememberFailure(job); code != "" {
		_ = conn.Write(ctx, websocket.MessageText, []byte(fmt.Sprintf(`{"kind":"error","code":%q}`, code)))
		return errTargetFailed
	}
	if query != nil {
		return f.contextCall(ctx, conn, query)
	}
	return nil
}

func (f *fakeAPI) contextCall(ctx context.Context, conn *websocket.Conn, query json.RawMessage) error {
	call, _ := json.Marshal(map[string]any{"kind": "context_call", "callId": "call-1", "query": query})
	if err := conn.Write(ctx, websocket.MessageText, call); err != nil {
		return err
	}
	// A read whose context ends closes the socket, so the wait for the
	// answer runs beside the read instead of bounding it.
	read := make(chan []byte, 1)
	go func() {
		_, data, err := conn.Read(ctx)
		if err == nil {
			read <- data
		}
	}()
	var data []byte
	select {
	case data = <-read:
	case <-time.After(time.Second):
		f.contextReply <- nil
		return nil
	}
	var frame struct {
		Kind   string          `json:"kind"`
		CallID string          `json:"callId"`
		Result json.RawMessage `json:"result"`
	}
	if json.Unmarshal(data, &frame) != nil || frame.Kind != "context_result" || frame.CallID != "call-1" {
		return fmt.Errorf("unexpected context answer %s", data)
	}
	f.contextReply <- frame.Result
	return nil
}

// readWindow admits one window as the worker does: begin, events frames with
// acks, attachments (all skipped), end; the digest must match the descriptor.
func (f *fakeAPI) readWindow(ctx context.Context, conn *websocket.Conn, want descriptor) ([]map[string]any, bool, error) {
	var raw []json.RawMessage
	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return nil, false, err
		}
		if kind == websocket.MessageBinary {
			continue
		}
		var frame struct {
			Kind         string            `json:"kind"`
			Digest       string            `json:"digest"`
			MessageCount int64             `json:"messageCount"`
			FromSeq      int64             `json:"fromSeq"`
			EventID      string            `json:"eventId"`
			Events       []json.RawMessage `json:"sourceMessageEvents"`
		}
		if err := json.Unmarshal(data, &frame); err != nil {
			return nil, false, err
		}
		switch frame.Kind {
		case "window_unavailable":
			return nil, true, nil
		case "window_begin":
			if frame.Digest != want.Digest || frame.MessageCount != want.MessageCount || frame.FromSeq != want.FromSeq {
				return nil, false, fmt.Errorf("window_begin %s does not match %+v", data, want)
			}
		case "events":
			raw = append(raw, frame.Events...)
			if err := conn.Write(ctx, websocket.MessageText, []byte(`{"kind":"ack","throughSeq":1}`)); err != nil {
				return nil, false, err
			}
		case "attachment_begin":
			skipped, _ := json.Marshal(map[string]any{"kind": "attachment_skipped", "eventId": frame.EventID})
			if err := conn.Write(ctx, websocket.MessageText, skipped); err != nil {
				return nil, false, err
			}
		case "window_end":
			return decodeWindow(raw, want)
		}
	}
}

func decodeWindow(raw []json.RawMessage, want descriptor) ([]map[string]any, bool, error) {
	encoded := make([][]byte, len(raw))
	events := make([]map[string]any, len(raw))
	for index, event := range raw {
		encoded[index] = event
		if err := json.Unmarshal(event, &events[index]); err != nil {
			return nil, false, err
		}
	}
	if windowDigest(encoded) != want.Digest || int64(len(raw)) != want.MessageCount {
		return nil, false, errors.New("streamed window does not match its digest")
	}
	return events, false, nil
}
