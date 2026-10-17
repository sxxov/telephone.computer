package sync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	stdsync "sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"telephone.computer/connector-runtime/localmatrix"
)

// maxParticipants is MAX_WINDOW_PARTICIPANTS: a window names at most this
// many senders, WhatsApp's group member cap.
const maxParticipants = 1024

// streamSession is one job's device side over one or more connections: it
// streams the windows the worker asks for, attachments after their window's
// events, and answers context calls from the local database.
type streamSession struct {
	service *Service
	chat    localmatrix.ChatScope
	feed    jobFeed
	// streamed counts windows streamed to the end, for the status. Each
	// window streams on its own goroutine, and the worker's next request
	// reaches the device before the previous goroutine counts its window.
	streamed atomic.Int64
	// unavailable counts the messages of the windows answered
	// window_unavailable (M10).
	unavailable atomic.Int64
	// draft is a refine job's draft frame, streamed after its window.
	draft []byte
	// refined receives a refine job's answer (ws/refine.ts `refined`).
	refined func(frame workerFrame)
}

// connection is the per-socket state of a session.
type connection struct {
	conn    *websocket.Conn
	mu      stdsync.Mutex
	skipped map[string]bool
	failed  chan error
}

func (c *connection) write(ctx context.Context, kind websocket.MessageType, payload []byte) error {
	return c.conn.Write(ctx, kind, payload)
}

func (c *connection) skip(eventID string) {
	c.mu.Lock()
	c.skipped[eventID] = true
	c.mu.Unlock()
}

func (c *connection) isSkipped(eventID string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.skipped[eventID]
}

// fail ends the session with a local error, such as a database read failure.
func (c *connection) fail(err error) {
	select {
	case c.failed <- err:
	default:
	}
}

// sessionReadTimeout is the code of a stream that ended because the worker sent
// nothing for streamReadTimeout.
const sessionReadTimeout = "read_timeout"

// streamReadTimeout is how long one read of the job socket may wait.
func (s *Service) streamReadTimeout() time.Duration {
	if s.cfg.StreamReadTimeout > 0 {
		return s.cfg.StreamReadTimeout
	}
	return streamReadTimeout
}

// run reads the worker's frames until the job ends or the socket closes.
func (session *streamSession) run(parent context.Context, conn *websocket.Conn) (sessionEnd, error) {
	frames := 0
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	defer conn.CloseNow()
	socket := &connection{conn: conn, skipped: map[string]bool{}, failed: make(chan error, 1)}
	var writers stdsync.WaitGroup
	defer writers.Wait()
	spawn := func(work func() error) {
		writers.Add(1)
		go func() {
			defer writers.Done()
			if err := work(); err != nil && ctx.Err() == nil {
				socket.fail(err)
				cancel()
			}
		}()
	}
	for {
		readCtx, stopRead := context.WithTimeout(ctx, session.service.streamReadTimeout())
		kind, data, err := conn.Read(readCtx)
		silent := errors.Is(readCtx.Err(), context.DeadlineExceeded)
		stopRead()
		if err != nil {
			select {
			case failure := <-socket.failed:
				return sessionEnd{}, failure
			default:
			}
			if parent.Err() != nil {
				return sessionEnd{}, parent.Err()
			}
			if silent && ctx.Err() == nil {
				return sessionEnd{kind: sessionClosed, code: sessionReadTimeout, frames: frames}, nil
			}
			return sessionEnd{kind: sessionClosed, code: fmt.Sprint(websocket.CloseStatus(err))}, nil
		}
		frames++
		var frame workerFrame
		if kind != websocket.MessageText || json.Unmarshal(data, &frame) != nil {
			return sessionEnd{kind: sessionClosed, code: "unreadable_frame"}, nil
		}
		switch frame.Kind {
		case "ready":
			if session.feed.first != nil {
				spawn(func() error { return session.streamFirst(ctx, socket) })
			}
		case "next_window":
			want := descriptor{FromSeq: frame.FromSeq, ThroughSeq: frame.ThroughSeq, MessageCount: frame.MessageCount, Digest: frame.Digest}
			index := frame.WindowIndex
			spawn(func() error { return session.streamNext(ctx, socket, index, want) })
		case "attachment_skipped":
			socket.skip(frame.EventID)
		case "context_call":
			callID, query := frame.CallID, frame.Query
			spawn(func() error { return session.answer(ctx, socket, callID, query) })
		case "refined":
			if session.refined != nil {
				session.refined(frame)
			}
		case "done":
			_ = conn.Close(websocket.StatusNormalClosure, "")
			return sessionEnd{kind: sessionDone}, nil
		case "error":
			return sessionEnd{kind: sessionFailed, code: frame.Code}, nil
		}
	}
}

func (session *streamSession) streamFirst(ctx context.Context, socket *connection) error {
	w, err := session.feed.first(ctx)
	if err != nil {
		return err
	}
	if err := session.send(ctx, socket, w); err != nil || session.draft == nil {
		return err
	}
	return socket.write(ctx, websocket.MessageText, session.draft)
}

func (session *streamSession) streamNext(ctx context.Context, socket *connection, index int64, want descriptor) error {
	w, ok, err := session.feed.next(ctx, index, want)
	if err != nil {
		return err
	}
	if !ok {
		session.unavailable.Add(want.MessageCount)
		session.service.log("sync.window_unavailable", Fields{"index": index})
		return socket.write(ctx, websocket.MessageText, encode(object{"kind": "window_unavailable"}))
	}
	return session.send(ctx, socket, w)
}

// participants names the window's senders once each, with the names the
// device knows; the device's own sender id is its account id.
func (session *streamSession) participants(ctx context.Context, w window) ([]object, error) {
	senders := []string{}
	seen := map[string]bool{}
	for _, row := range w.Rows {
		if row.Kind == localmatrix.ChatRowMessage && !seen[row.SenderID] && len(senders) < maxParticipants {
			seen[row.SenderID] = true
			senders = append(senders, row.SenderID)
		}
	}
	names := map[string]string{}
	if session.service.cfg.Profiles != nil && len(senders) > 0 {
		found, err := session.service.cfg.Profiles(ctx, senders)
		if err != nil {
			return nil, fmt.Errorf("read window participants: %w", err)
		}
		names = found
	}
	result := make([]object, len(senders))
	for index, sender := range senders {
		name := names[sender]
		if len(name) > 256 {
			name = ""
		}
		result[index] = object{"senderId": sender, "displayName": name}
	}
	return result, nil
}

// send streams one window: window_begin, its events frames, the
// attachments of its media messages, then window_end.
func (session *streamSession) send(ctx context.Context, socket *connection, w window) error {
	participants, err := session.participants(ctx, w)
	if err != nil {
		return err
	}
	cfg := session.service.cfg
	begin := object{
		"kind": "window_begin", "chatKey": session.chat.Key(),
		"fromSeq": w.FromSeq, "throughSeq": w.ThroughSeq, "messageCount": len(w.Rows), "digest": w.Digest,
		"selfSenderIds": []string{session.chat.AccountID}, "participants": participants,
		"contextScope": object{"connectionId": cfg.ConnectionID, "generation": cfg.Generation, "chat": chatObject(session.chat)},
	}
	if err := socket.write(ctx, websocket.MessageText, encode(begin)); err != nil {
		return err
	}
	for _, frame := range frames(w, cfg.Limits.FrameEvents, cfg.Limits.FrameBytes) {
		if err := socket.write(ctx, websocket.MessageText, frame); err != nil {
			return err
		}
	}
	for _, row := range w.Rows {
		if row.Kind == localmatrix.ChatRowMessage && row.MediaHandle != "" {
			if err := session.attachment(ctx, socket, row); err != nil {
				return err
			}
		}
	}
	if err := socket.write(ctx, websocket.MessageText, encode(object{"kind": "window_end"})); err != nil {
		return err
	}
	session.streamed.Add(1)
	session.service.log("sync.window_streamed", Fields{"chatKey": session.chat.Key(), "count": len(w.Rows)})
	return nil
}

// attachment streams one message's media (P2-11) when the device can fetch
// it: attachment_begin with its size and SHA-256, binary chunks of at most
// a frame, then attachment_end. When the worker answers attachment_skipped,
// the rest of the bytes are not sent.
func (session *streamSession) attachment(ctx context.Context, socket *connection, row localmatrix.ChatRow) error {
	source := session.service.cfg.Media
	if source == nil {
		return nil
	}
	media, err := source(ctx, session.chat, row.MediaHandle, mediaMaxBytes)
	if err != nil || media == nil {
		if err != nil {
			session.service.log("sync.attachment_unavailable", Fields{"kind": "fetch_failed"})
		}
		return nil
	}
	sum := sha256.Sum256(media.Bytes)
	err = socket.write(ctx, websocket.MessageText, encode(object{
		"kind": "attachment_begin", "eventId": row.EventID, "mime": media.Mime,
		"bytes": len(media.Bytes), "digest": hex.EncodeToString(sum[:]),
	}))
	if err != nil {
		return err
	}
	chunk := session.service.cfg.Limits.FrameBytes
	for start := 0; start < len(media.Bytes) && !socket.isSkipped(row.EventID); start += chunk {
		if err := socket.write(ctx, websocket.MessageBinary, media.Bytes[start:min(start+chunk, len(media.Bytes))]); err != nil {
			return err
		}
	}
	return socket.write(ctx, websocket.MessageText, encode(object{"kind": "attachment_end"}))
}

// answer replies to one context call from the local database within the
// call's deadline and result bound; a call the device cannot answer in time
// gets no reply, and the worker tells the model it timed out.
func (session *streamSession) answer(ctx context.Context, socket *connection, callID string, query json.RawMessage) error {
	cfg := session.service.cfg
	if cfg.Context == nil || len(callID) == 0 || len(callID) > 64 || len(query) > cfg.Limits.ContextCallBytes {
		return nil
	}
	callCtx, cancel := context.WithTimeout(ctx, time.Duration(cfg.Limits.ContextCallMS)*time.Millisecond)
	defer cancel()
	started := session.service.clock.Now()
	result, err := cfg.Context(callCtx, session.chat.AccountID, query)
	if err != nil || len(result) > cfg.Limits.ContextResultBytes || callCtx.Err() != nil {
		session.service.log("sync.context_unanswered", Fields{"kind": contextFailure(err, callCtx)})
		return nil
	}
	session.service.log("sync.context_answered", Fields{"durationMs": session.service.clock.Now().Sub(started).Milliseconds()})
	return socket.write(ctx, websocket.MessageText,
		encode(object{"kind": "context_result", "callId": callID, "result": rawJSON(result)}))
}

func contextFailure(err error, ctx context.Context) string {
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return "timeout"
	case err != nil:
		return "unavailable"
	default:
		return "too_large"
	}
}
