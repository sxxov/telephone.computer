package sync

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// TakeLeftoverToken reads the session token host's keychain holds, then, if it holds one, deletes it and then its
// provider (deleteSessionToken), and returns it, "" for none: a Start that creates core.sqlite takes the token an
// earlier install left, which iOS keeps across an uninstall, before the store exists, so that install's session never
// outlives a Start that answers. A keychain that refuses the read or a delete fails it with the host's error.
func TakeLeftoverToken(ctx context.Context, host corev1.PlatformHostService) (string, error) {
	token, err := readSessionSecret(ctx, host, corev1.Secret_SECRET_SESSION_TOKEN)
	if err != nil || token == "" {
		return "", err
	}
	if err := deleteSessionToken(ctx, host); err != nil {
		return "", err
	}
	return token, nil
}

// QueueLeftoverSignOut hands Run token, one an earlier install left (TakeLeftoverToken), held in memory only: Run signs
// its session out on our server once, ignoring the answer, so that install's device row rings nobody; a send Run's end
// cuts off, the next Run sends again. A process that ends before the answer loses it, and the row stays until it is
// revoked by hand. It sends nothing itself, and needs the windows' client.
func (s *Sync) QueueLeftoverSignOut(token string) {
	s.leftover.Store(&token)
}
