package reply

import (
	"context"
	"database/sql"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/suggest"
)

// Get answers which of the asked messages of the caller's chat any member's window flagged, each with the options the
// Space holds for it, in one control read: authz decides once whether the Space shares the caller's chat with them,
// then each flagged message's row is read (suggest.Find), which decides its own grant. A message no window flagged is
// left out; a flagged one with no valid row answers none.
func (s *Service) Get(ctx context.Context, req apiv1server.SuggestionServiceGetRequest) (
	apiv1server.SuggestionServiceGetResponse, error,
) {
	user := session.ReadCaller(ctx).User
	c := suggest.Chat{Owner: user, Key: req.ChatKey}
	var res apiv1server.SuggestionServiceGetResponse
	err := s.control.Read(ctx, func(tx *sql.Tx) error {
		if _, err := authz.Check(ctx, tx, user, authz.ReadMemories,
			authz.Resource{Space: req.SpaceId, Owner: user, Chat: req.ChatKey}); err != nil {
			return err
		}
		canonical, registered, err := suggest.ReadCanonical(ctx, tx, c)
		if err != nil || !registered {
			return err
		}
		flagged, err := suggest.FilterReplyable(ctx, tx, canonical, req.MessageIds)
		if err != nil {
			return err
		}
		for _, id := range flagged {
			options, _, err := suggest.Find(ctx, tx, user,
				s.readKey(req.SpaceId, suggest.Target{Canonical: canonical, Message: id}))
			if err != nil {
				return err
			}
			res.Messages = append(res.Messages, apiv1server.FlaggedMessage{Id: id, Options: convertOptions(options)})
		}
		return nil
	})
	return res, err
}
