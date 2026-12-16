package reply

import (
	"context"
	"database/sql"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/ingest"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// generateFlightKey names one answer: the Space, the canonical target and the rev its start read, so every member's
// call for one message joins one run, and a change of the target starts another.
type generateFlightKey struct {
	space  string
	target suggest.Target
	rev    int64
}

// generateFlight is one answer in flight, which each call for its key joins until done closes.
type generateFlight struct{ done chan struct{} }

// generateStart is a generation's start: what the answer's one control read decides, the options the Space already
// holds, if found, and when the generation began.
type generateStart struct {
	answerStart
	options []suggest.Option
	found   bool
	at      time.Time
}

// Generate answers the options the Space holds for req's target, making them on a miss (RFC §7.5, "Space memories").
// Its start refuses a chat the Space does not share with the caller as PermissionDenied, and a target no member's
// window flagged as FailedPrecondition, before any model call. A miss joins the answer in flight for the target, or
// starts one, and waits for it; the call then answers what the cache answers the caller, none when a change raced the
// answer or the answer failed. A call that ends first leaves the answer running for the next.
func (s *Service) Generate(ctx context.Context, req apiv1server.GenerateRequest) (apiv1server.GenerateResponse,
	error,
) {
	user := session.ReadCaller(ctx).User
	start, err := s.readGenerateStart(ctx, user, req)
	if err != nil || start.found {
		return apiv1server.GenerateResponse{Options: convertOptions(start.options)}, err
	}
	f := s.joinGenerate(ctx, user, start, req)
	select {
	case <-f.done:
	case <-ctx.Done():
		return apiv1server.GenerateResponse{}, refuseEndedAnswer(ctx)
	}
	var options []suggest.Option
	err = s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		options, _, err = suggest.Find(ctx, tx, user, start.key)
		return err
	})
	return apiv1server.GenerateResponse{Options: convertOptions(options)}, err
}

// readGenerateStart is a generation's one control read for user: the answer's start (readAnswerStart), and the
// options the Space holds for the target, if valid.
func (s *Service) readGenerateStart(ctx context.Context, user string, req apiv1server.GenerateRequest) (
	start generateStart, err error,
) {
	err = s.control.Read(ctx, func(tx *sql.Tx) error {
		if start.answerStart, err = s.readAnswerStart(ctx, tx, user, req.SpaceId, req.ChatKey,
			req.Target.Id); err != nil {
			return err
		}
		start.options, start.found, err = suggest.Find(ctx, tx, user, start.key)
		return err
	})
	start.at = time.Now()
	return start, err
}

// joinGenerate returns the answer in flight for start's target, or starts one for user's req, detached from ctx.
func (s *Service) joinGenerate(ctx context.Context, user string, start generateStart,
	req apiv1server.GenerateRequest,
) *generateFlight {
	key := generateFlightKey{space: start.key.Space, target: start.key.Target, rev: start.epochs.Target}
	s.mu.Lock()
	defer s.mu.Unlock()
	if f := s.flights[key]; f != nil {
		return f
	}
	f := &generateFlight{done: make(chan struct{})}
	s.flights[key] = f
	go s.runGenerate(context.WithoutCancel(ctx), key, f, user, start,
		buildAnswerTarget(user, req.Target, req.Context, req.Participants, req.Self))
	return f
}

// runGenerate makes the options of start's target for user and keeps them, then ends f: the answer, within
// answerTimeout, then its one conditional write. A failed answer keeps nothing, and a refused write logs NotKept.
// It first reads the cache again and ends at once on a hit: a start that missed while another answer for the target
// was writing begins its run only after that answer left the flights, and its newer generation would replace options
// members have already read.
func (s *Service) runGenerate(ctx context.Context, key generateFlightKey, f *generateFlight, user string,
	start generateStart, target ingest.Target,
) {
	defer func() {
		s.mu.Lock()
		delete(s.flights, key)
		s.mu.Unlock()
		close(f.done)
	}()
	ctx, cancel := context.WithTimeout(ctx, answerTimeout)
	defer cancel()
	var found bool
	if err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		_, found, err = suggest.Find(ctx, tx, user, start.key)
		return err
	}); err != nil || found {
		if err != nil {
			s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
		}
		return
	}
	entry, err := s.writeAnswer(ctx, user, start.answerStart, target, sensitive.Text{})
	if err != nil {
		s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
		return
	}
	entry.Generation = start.at
	var wrote bool
	err = s.control.Write(ctx, func(tx *sql.Tx) (err error) {
		wrote, err = suggest.Put(ctx, tx, user, entry, time.Now())
		return err
	})
	switch {
	case err != nil:
		s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
	case !wrote:
		s.logger.InfoContext(ctx, NotKept)
	}
}
