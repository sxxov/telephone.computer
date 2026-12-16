package reply

import (
	"context"
	"database/sql"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/ingest"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// askFlightKey names one Ask: the Space, the canonical target and the rev its start read, the asker, and the digest of
// their words (ingest.HashAsk). The asker is in it so that no other member's call, the same words or not, ever joins
// it and receives the asker's options (C104); the target and rev, so that the same words for another message, or after
// a change of this one, start another.
type askFlightKey struct {
	space  string
	target suggest.Target
	rev    int64
	asker  string
	words  string
}

// Ask answers up to three options for req's target, written from the caller's words, to the caller alone (C104, SU-3;
// RFC §7.5, "Space memories"). Its start refuses as Generate's does, before any model call. It never reads or writes
// the cache: it joins the caller's Ask in flight for the same target and words, or starts one, and waits for it. The
// answer's end runs the cache write's check over what it read and showed (suggest.CheckEntry), and the call answers no
// options when that check or the answer failed. A call that ends first leaves the answer running for its retry.
func (s *Service) Ask(ctx context.Context, req apiv1server.AskRequest) (apiv1server.AskResponse, error) {
	user := session.ReadCaller(ctx).User
	var start answerStart
	if err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		start, err = s.readAnswerStart(ctx, tx, user, req.SpaceId, req.ChatKey, req.Target.Id)
		return err
	}); err != nil {
		return apiv1server.AskResponse{}, err
	}
	options, err := s.joinAsk(ctx, user, start, req).wait(ctx)
	return apiv1server.AskResponse{Options: convertOptions(options)}, err
}

// joinAsk returns user's Ask in flight for start's target and req's words, or starts one, detached from ctx. Its
// options live only as long as the flight: nothing keeps them.
func (s *Service) joinAsk(ctx context.Context, user string, start answerStart,
	req apiv1server.AskRequest,
) *flight[[]suggest.Option] {
	key := askFlightKey{space: start.key.Space, target: start.key.Target, rev: start.epochs.Target, asker: user,
		words: ingest.HashAsk(req.Words)}
	target := buildAnswerTarget(user, req.Target, req.Context, req.Participants, req.Self)
	return s.asks.join(ctx, key, func(ctx context.Context) []suggest.Option {
		return s.runAsk(ctx, user, start, target, req.Words)
	})
}

// runAsk writes the options of start's target for user, as words ask: the answer, then one control transaction that
// runs suggest.CheckEntry over the answer's entry, the grant to user of every chat it depends on, the start's rev and
// each chat's first-read epoch, and no invalidation in flight. It returns the options only when that passes; a failed
// check logs NotAnswered, and a failed answer NotGenerated.
func (s *Service) runAsk(ctx context.Context, user string, start answerStart, target ingest.Target,
	words sensitive.Text,
) []suggest.Option {
	entry, err := s.writeAnswer(ctx, user, start, target, words)
	if err != nil {
		s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
		return nil
	}
	var passed bool
	err = s.control.Write(ctx, func(tx *sql.Tx) (err error) {
		passed, err = suggest.CheckEntry(ctx, tx, user, entry)
		return err
	})
	switch {
	case err != nil:
		s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
	case !passed:
		s.logger.InfoContext(ctx, NotAnswered)
	default:
		return entry.Options
	}
	return nil
}
