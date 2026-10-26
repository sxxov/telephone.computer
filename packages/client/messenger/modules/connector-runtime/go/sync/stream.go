package sync

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/coder/websocket"
)

// Streaming a job (target §4.1 step 5; contracts http/stream.ts and
// ws/job-stream.ts): ask for a single-use stream ticket, open the job's
// WebSocket with only that ticket (no session cookie reaches a worker),
// retry the server's 503 queued and worker_starting answers after its
// Retry-After with bounded attempts, then stream what the worker asks for.

type streamEnd int

const (
	// streamDone: the worker sent done; the job committed.
	streamDone streamEnd = iota
	// streamFinished: the job ended without this device (committed by an
	// earlier stream, or failed for good).
	streamFinished
	// streamFailed: the worker sent an error frame; code names it.
	streamFailed
	// streamLockLost: the API wants the chat's upload lock at the job's generation.
	streamLockLost
	// streamUnknownJob: the API does not know the job.
	streamUnknownJob
	// streamExhausted: the bounded attempts ran out.
	streamExhausted
	// streamPaused: the API will give a history job no machine while its
	// Space's history (or this member's) is paused (BP-04); After is the
	// period's end.
	streamPaused
	// streamSpendHeld: OpenAI's spend limit refused the job and the API put it back
	// to run again (C143, llm_budget_reached); After is the time until then. The job
	// stays queued on the server, and the item waits that long and asks again.
	streamSpendHeld
)

type streamResult struct {
	End  streamEnd
	Code string
	// After is the server's last Retry-After, when it asked to wait.
	After time.Duration
}

// jobFeed is what one job streams: a window or edit job its one window when
// the worker is ready, a history job each window it asks for by index.
type jobFeed struct {
	first func(ctx context.Context) (window, error)
	// next returns history window index; ok is false when it can no longer
	// be built as planned, and the device answers window_unavailable.
	next func(ctx context.Context, index int64, want descriptor) (window, bool, error)
}

// socketURL is the job WebSocket on the API origin.
func socketURL(origin, jobID string) (string, error) {
	parsed, err := url.Parse(origin)
	if err != nil {
		return "", err
	}
	switch parsed.Scheme {
	case "https":
		parsed.Scheme = "wss"
	case "http":
		parsed.Scheme = "ws"
	default:
		return "", errors.New("API origin is neither https nor http")
	}
	parsed.Path = "/v2/jobs/" + url.PathEscape(jobID) + "/stream"
	parsed.RawPath = ""
	return parsed.String(), nil
}

// streamJob streams one job to its end, or until the attempts run out.
func (s *Service) streamJob(ctx context.Context, jobID string, session *streamSession) (streamResult, error) {
	ticket := ""
	silent := 0
	for attempt := 0; attempt < streamAttempts; attempt++ {
		if ticket == "" {
			issued, err := s.api.streamTicket(ctx, jobID)
			if err != nil {
				return streamResult{}, err
			}
			switch issued.Kind {
			case "issued":
				ticket = issued.Ticket
			case "queued":
				if err := wait(ctx, s.clock, max(issued.RetryAfter, retryBase)); err != nil {
					return streamResult{}, err
				}
				continue
			case "job_finished":
				return streamResult{End: streamFinished}, nil
			case "history_paused":
				return streamResult{End: streamPaused, After: issued.RetryAfter}, nil
			case "llm_budget_reached":
				// Not a try: the limit can last days, and the job is accepted work that waits for it. A worker
				// refused by the limit closes the socket with 1013, and the new ticket the device asks for then lands here.
				return streamResult{End: streamSpendHeld, After: issued.RetryAfter}, nil
			case "upload_lock_required":
				return streamResult{End: streamLockLost}, nil
			case "unknown_job":
				return streamResult{End: streamUnknownJob}, nil
			default:
				if err := blocking(issued.Kind); err != nil {
					return streamResult{}, err
				}
				return streamResult{End: streamFailed, Code: issued.Kind}, nil
			}
		}
		result, retry, err := s.connect(ctx, jobID, ticket, session)
		if err != nil || !retry.again {
			return result, err
		}
		if !retry.silent {
			silent = 0
		} else if silent++; silent >= streamSilentMax {
			return streamResult{End: streamFailed, Code: "worker_silent"}, nil
		}
		if retry.newTicket {
			ticket = ""
		}
		if err := wait(ctx, s.clock, max(retry.after, retryBase)); err != nil {
			return streamResult{}, err
		}
	}
	return streamResult{End: streamExhausted}, nil
}

type connectRetry struct {
	again     bool
	newTicket bool
	after     time.Duration
	// silent: the stream ended because the worker sent nothing, and had sent nothing before.
	silent bool
}

// connect opens the job socket with the ticket and runs the session.
func (s *Service) connect(ctx context.Context, jobID, ticket string, session *streamSession) (streamResult, connectRetry, error) {
	target, err := socketURL(s.cfg.Origin, jobID)
	if err != nil {
		return streamResult{}, connectRetry{}, err
	}
	dialCtx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	header := http.Header{}
	header.Set("Authorization", "Bearer "+ticket)
	header.Set(appVersionHeader, s.cfg.AppVersion)
	conn, response, err := websocket.Dial(dialCtx, target, &websocket.DialOptions{HTTPClient: s.socketClient, HTTPHeader: header})
	if err != nil {
		return s.refused(response, err)
	}
	conn.SetReadLimit(int64(s.cfg.Limits.FrameBytes) * 2)
	end, err := session.run(ctx, conn)
	if err != nil {
		return streamResult{}, connectRetry{}, err
	}
	s.log("sync.stream_ended", Fields{"jobId": jobID, "state": [...]string{"done", "failed", "closed"}[end.kind], "code": end.code})
	switch end.kind {
	case sessionDone:
		return streamResult{End: streamDone}, connectRetry{}, nil
	case sessionFailed:
		return streamResult{End: streamFailed, Code: end.code}, connectRetry{}, nil
	default:
		// A history job requeued from its checkpoint (1013), or a dropped
		// socket: ask for a new ticket for the same job.
		return streamResult{}, connectRetry{again: true, newTicket: true,
			silent: end.code == sessionReadTimeout && end.frames == 0}, nil
	}
}

// refused reads the API's answer to a refused upgrade (JobStreamRefusal).
func (s *Service) refused(response *http.Response, cause error) (streamResult, connectRetry, error) {
	if response == nil || response.Body == nil {
		s.log("sync.stream_connect_failed", Fields{"kind": "transport"})
		return streamResult{}, connectRetry{again: true, newTicket: true, after: retryBase}, nil
	}
	defer response.Body.Close()
	result, err := readAnswer(response)
	if err != nil {
		s.log("sync.stream_connect_failed", Fields{"kind": "unreadable", "status": response.StatusCode})
		return streamResult{}, connectRetry{again: true, newTicket: true, after: retryBase}, nil
	}
	switch result.Kind {
	case "queued", "worker_starting":
		s.log("sync.stream_waiting", Fields{"kind": result.Kind, "durationMs": result.RetryAfter.Milliseconds()})
		return streamResult{}, connectRetry{again: true, after: result.RetryAfter}, nil
	case "invalid_ticket":
		return streamResult{}, connectRetry{again: true, newTicket: true}, nil
	case "job_finished":
		return streamResult{End: streamFinished}, connectRetry{}, nil
	case "upload_lock_required":
		return streamResult{End: streamLockLost}, connectRetry{}, nil
	}
	if err := blocking(result.Kind); err != nil {
		return streamResult{}, connectRetry{}, err
	}
	return streamResult{End: streamFailed, Code: result.Kind}, connectRetry{}, errors.Join(cause, errUnsupported)
}

type sessionEndKind int

const (
	sessionDone sessionEndKind = iota
	sessionFailed
	sessionClosed
)

type sessionEnd struct {
	kind sessionEndKind
	code string
	// frames counts the frames the worker sent before a read timeout.
	frames int
}

// workerFrame is one frame a worker sends; the fields read depend on its kind.
type workerFrame struct {
	Kind         string          `json:"kind"`
	Code         string          `json:"code"`
	EventID      string          `json:"eventId"`
	CallID       string          `json:"callId"`
	Query        json.RawMessage `json:"query"`
	WindowIndex  int64           `json:"windowIndex"`
	FromSeq      int64           `json:"fromSeq"`
	ThroughSeq   int64           `json:"throughSeq"`
	MessageCount int64           `json:"messageCount"`
	Digest       string          `json:"digest"`
	// DraftRevision and Text are a refine job's answer.
	DraftRevision int64  `json:"draftRevision"`
	Text          string `json:"text"`
}
