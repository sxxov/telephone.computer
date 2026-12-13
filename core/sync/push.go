package sync

import (
	"context"

	coredb "telephone.computer/core/store/gen"
)

// RecordPushTokenDigest records that account's endpoint was given for the token whose digest is tokenDigest, unless
// the session mark was taken in has ended since: our server deleted that endpoint with the session, and the session's
// end forgot every digest (forgetSession), so a record written after it would have the next session's registration
// skip an account that holds no endpoint. It records nothing then. An account deleted meanwhile changes nothing.
func (s *Sync) RecordPushTokenDigest(ctx context.Context, mark SessionMark, account int64, tokenDigest string) error {
	return s.store.Write(ctx, func(q *coredb.Queries) error {
		// endSession moves the session on before its forget, which this write commits before or reads after.
		if s.session.Load() != mark.ended {
			return nil
		}
		return q.SetAccountPushTokenDigest(ctx, coredb.SetAccountPushTokenDigestParams{PushTokenDigest: tokenDigest,
			ID: account})
	})
}
