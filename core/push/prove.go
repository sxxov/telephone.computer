package push

import (
	"context"

	"telephone.computer/shared/sensitive"
)

// ProveToken echoes the challenge a challenge doorbell carried, which proves the token SetPushToken kept, then registers
// as SetPushToken does. A process the app has set no token in has none to prove: the challenge was sent to a token an
// earlier process set, and the app's SetPushToken at launch has our server send another.
func (s *Service) ProveToken(ctx context.Context, challenge sensitive.Secret) error {
	if !s.takeTurn(ctx) {
		return ctx.Err()
	}
	defer s.returnTurn()
	if s.token == nil {
		return nil
	}
	return s.register(ctx, challenge)
}
