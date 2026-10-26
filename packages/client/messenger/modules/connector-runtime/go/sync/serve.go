package sync

import (
	"context"
	"errors"
	"regexp"
	stdsync "sync"

	"telephone.computer/connector-runtime/localmatrix"
)

// Target jobs (target §3, §4.2; contracts native/jobs.ts): a `suggest` job
// regenerating a target's options (P3-06) or a `refine` job revising the
// composer draft (P3-07), which the app asks the service to stream. The API
// enqueued the job for this device; the service streams the target window,
// a refine job's draft, and answers context calls, then hints a status
// change. How each stream ended is kept in memory only: a suggest job's
// options are cached by the API, and a refinement is never kept anywhere
// else (P3-07).

// targetJobStreams bounds the target jobs streamed at once: the targets of about
// one screen of a chat; more wait for a free stream.
const targetJobStreams = 4

// targetJobsKept bounds the target jobs whose end is remembered; the oldest ended
// one is forgotten first, and the app reads a forgotten job as `unknown`.
const targetJobsKept = 64

var streamCodePattern = regexp.MustCompile(`^[a-z_]{1,64}$`)

// TargetJob is one job the app asks the service to stream.
type TargetJob struct {
	JobID string
	// Kind is suggest or refine.
	Kind string
	Chat localmatrix.ChatScope
	// TargetMessageID is the replyable message the job is for.
	TargetMessageID string
	// Draft is a refine job's draft; a suggest job has none.
	Draft *Draft
}

// Draft is the composer draft a refine job revises, at one draft revision.
type Draft struct {
	Revision    int64
	Text        string
	Instruction string
}

// Refined is a refine job's answer for the draft revision it was asked for.
type Refined struct {
	DraftRevision int64
	Text          string
}

// JobStream is how a target job's stream stands: streaming, done or failed
// (with a code); unknown for a job the service was not asked to stream.
type JobStream struct {
	State   string
	Code    string
	Refined *Refined
}

type targetJobs struct {
	mu      stdsync.Mutex
	streams map[string]*JobStream
	// order holds job ids in the order the app asked for them.
	order []string
	slots chan struct{}
}

func failedStream(code string) JobStream {
	if !streamCodePattern.MatchString(code) {
		code = "unsupported_answer"
	}
	return JobStream{State: "failed", Code: code}
}

func validTargetJob(job TargetJob) bool {
	return jobIDPattern.MatchString(job.JobID) && job.TargetMessageID != "" &&
		((job.Kind == "suggest" && job.Draft == nil) || (job.Kind == "refine" && job.Draft != nil))
}

// StreamJob starts streaming a target job, or reports the stream already
// started for it: asking again starts nothing new.
func (s *Service) StreamJob(job TargetJob) (JobStream, error) {
	if !validTargetJob(job) || s.cfg.Limits.SuggestContext < 1 {
		return JobStream{}, errors.New("invalid target job")
	}
	jobs := &s.jobs
	jobs.mu.Lock()
	defer jobs.mu.Unlock()
	if known, ok := jobs.streams[job.JobID]; ok {
		return *known, nil
	}
	if s.ctx.Err() != nil {
		return failedStream("stopped"), nil
	}
	if state := s.blockedState(); state != "" {
		return failedStream(state), nil
	}
	if !jobs.remember(job.JobID) {
		return failedStream("busy"), nil
	}
	go s.serve(job)
	return JobStream{State: "streaming"}, nil
}

// JobState reports how a target job's stream stands.
func (s *Service) JobState(jobID string) JobStream {
	s.jobs.mu.Lock()
	defer s.jobs.mu.Unlock()
	if known, ok := s.jobs.streams[jobID]; ok {
		return *known
	}
	return JobStream{State: "unknown"}
}

// remember records a new streaming job, forgetting the oldest ended one when
// the record is full; false when every remembered job is still streaming.
func (jobs *targetJobs) remember(jobID string) bool {
	if jobs.streams == nil {
		jobs.streams = map[string]*JobStream{}
		jobs.slots = make(chan struct{}, targetJobStreams)
	}
	if len(jobs.order) >= targetJobsKept {
		index := -1
		for at, id := range jobs.order {
			if jobs.streams[id].State != "streaming" {
				index = at
				break
			}
		}
		if index < 0 {
			return false
		}
		delete(jobs.streams, jobs.order[index])
		jobs.order = append(jobs.order[:index], jobs.order[index+1:]...)
	}
	jobs.streams[jobID] = &JobStream{State: "streaming"}
	jobs.order = append(jobs.order, jobID)
	return true
}

func (s *Service) serve(job TargetJob) {
	started := s.clock.Now()
	result := failedStream("stopped")
	select {
	case s.jobs.slots <- struct{}{}:
		result = s.streamTargetJob(s.ctx, job)
		<-s.jobs.slots
	case <-s.ctx.Done():
	}
	s.jobs.mu.Lock()
	if known, ok := s.jobs.streams[job.JobID]; ok {
		*known = result
	}
	s.jobs.mu.Unlock()
	s.log("sync.target_job_streamed", Fields{"jobId": job.JobID, "kind": job.Kind, "state": result.State,
		"code": result.Code, "durationMs": s.clock.Now().Sub(started).Milliseconds()})
	s.changed()
}

// streamTargetJob streams the target window, a refine job's draft after it, and
// reads the job's answer.
func (s *Service) streamTargetJob(ctx context.Context, job TargetJob) JobStream {
	w, ok, err := s.targetWindow(ctx, job.Chat, job.TargetMessageID)
	if err != nil {
		return failedStream("local_read")
	}
	if !ok {
		return failedStream("target_unavailable")
	}
	session := &streamSession{service: s, chat: job.Chat, feed: jobFeed{
		first: func(context.Context) (window, error) { return w, nil },
	}}
	var refined *Refined
	if job.Draft != nil {
		draft := *job.Draft
		session.draft = encode(object{"kind": "draft", "draftRevision": draft.Revision,
			"text": draft.Text, "instruction": draft.Instruction})
		// The worker answers the device that asked, for the revision it asked about.
		session.refined = func(frame workerFrame) {
			if frame.DraftRevision == draft.Revision && frame.Text != "" {
				refined = &Refined{DraftRevision: frame.DraftRevision, Text: frame.Text}
			}
		}
	}
	result, err := s.streamJob(ctx, job.JobID, session)
	if err != nil {
		return s.targetStreamFailure(ctx, err)
	}
	return targetStreamEnd(job, result, refined)
}

func (s *Service) targetStreamFailure(ctx context.Context, err error) JobStream {
	var stop errBlocked
	switch {
	case errors.As(err, &stop):
		s.answerSeen(stop.kind)
		return failedStream(stop.kind)
	case ctx.Err() != nil:
		return failedStream("stopped")
	case errors.Is(err, errUnsupported):
		return failedStream("unsupported_answer")
	}
	return failedStream("stream_error")
}

// targetStreamEnd maps how a job's stream ended to its state. A suggest job
// that ended without this device is done: its options, if any, are cached.
func targetStreamEnd(job TargetJob, result streamResult, refined *Refined) JobStream {
	switch result.End {
	case streamDone, streamFinished:
		if job.Kind == "suggest" {
			return JobStream{State: "done"}
		}
		if refined == nil {
			return failedStream(map[bool]string{true: "job_finished", false: "no_refinement"}[result.End == streamFinished])
		}
		return JobStream{State: "done", Refined: refined}
	case streamFailed:
		return failedStream(result.Code)
	case streamUnknownJob:
		return failedStream("unknown_job")
	case streamLockLost:
		return failedStream("upload_lock_required")
	case streamSpendHeld:
		return failedStream("llm_budget_reached")
	}
	return failedStream("stream_exhausted")
}
