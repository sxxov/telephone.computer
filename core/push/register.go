package push

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/random"
	"telephone.computer/shared/sensitive"
)

// errUnproven is why an account got no endpoint: our server no longer holds the token proven, as when another device
// proved it meanwhile, and has sent it a challenge doorbell, whose echo registers the account.
var errUnproven = errors.New("push: our server holds the token unproven")

// SetPushToken keeps the token the app holds at its gateway, in memory alone, and registers it with our server
// (register). The app calls it at every launch and on rotation. It answers once our server has proven the token and
// each account whose endpoint was given for another token has a new one, or once our server has sent the token a
// challenge doorbell, whose echo (ProveToken) goes on from there.
func (s *Service) SetPushToken(ctx context.Context, req *corev1.SetPushTokenRequest) (*corev1.SetPushTokenResponse,
	error,
) {
	if !s.takeTurn(ctx) {
		return nil, ctx.Err()
	}
	defer s.returnTurn()
	s.token = &gatewayToken{gateway: req.GetGateway(), token: req.GetToken()}
	if err := s.register(ctx, sensitive.Secret{}); err != nil {
		return nil, err
	}
	return &corev1.SetPushTokenResponse{}, nil
}

// register proves the token to our server with a call that names no account, echoing challenge if one is set, which
// also sets where our server rings the device for its own changes. Our server answering it unproven has sent the
// token a challenge doorbell, and register ends there. Once it is proven, each account whose endpoint was given for
// another token gets one for this token (registerAccount), read from core.sqlite in one read. An account that gets none
// is logged and registers again at the next registration, as its digest still differs; the device's own call failing
// fails register. The caller has the turn.
func (s *Service) register(ctx context.Context, challenge sensitive.Secret) error {
	windows, err := s.loadSync()
	if err != nil {
		return err
	}
	client, err := windows.LoadClient()
	if err != nil {
		return err
	}
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	proven, err := echoChallenge(ctx, client, s.token, challenge)
	if err != nil || !proven {
		return err
	}
	accounts, err := st.ListPushAccounts(ctx)
	if err != nil {
		return err
	}
	tokenDigest := s.token.deriveDigest()
	for _, account := range accounts {
		if account.TokenDigest == tokenDigest {
			continue
		}
		switch err := s.registerAccount(ctx, st, client, account, tokenDigest); {
		case errors.Is(err, errUnproven):
			return nil
		case err != nil:
			s.log.WarnContext(ctx, "an account's push endpoint was not set", logging.Attr.LogErrClass(err))
		}
	}
	return nil
}

// registerAccount gives account an endpoint for the token whose digest is tokenDigest, in three steps: it keeps the
// account's reference, minting one at its first registration, asks our server for the endpoint under it, and then
// records the token's digest, so a registration that stops before the record runs again. The reference is written
// before the call that names it: a call made under a reference the process died before keeping would hold one of the
// device's endpoint slots on our server under a name the device never lists. Nothing keeps the endpoint: it is a
// secret, which only the network's own registration may hold.
func (s *Service) registerAccount(ctx context.Context, st *store.Store, client *coresync.Client,
	account store.PushAccount, tokenDigest string,
) error {
	reference, err := keepReference(ctx, st, account)
	if err != nil {
		return err
	}
	proven, _, err := client.SetPushRegistration(ctx, &apiv1.SetPushRegistrationRequest{Gateway: s.token.gateway,
		Token: s.token.token, Login: reference})
	switch {
	case err != nil:
		return err
	case !proven:
		return errUnproven
	}
	return recordTokenDigest(ctx, st, account, tokenDigest)
}

// keepReference returns account's push reference, minting it at its first registration: random, so our server cannot
// tell which network account it names.
func keepReference(ctx context.Context, st *store.Store, account store.PushAccount) (string, error) {
	if account.Reference != "" {
		return account.Reference, nil
	}
	minted, err := random.MakeToken()
	if err != nil {
		return "", err
	}
	return st.KeepPushReference(ctx, account.ID, minted)
}

// recordTokenDigest records that account's endpoint is for the token whose digest is tokenDigest, so the next
// registration of the same token skips it.
func recordTokenDigest(ctx context.Context, st *store.Store, account store.PushAccount, tokenDigest string) error {
	return st.SetPushTokenDigest(ctx, account.ID, tokenDigest)
}

// deriveDigest returns the digest core.sqlite keeps of the token, with its gateway, so a token that moves to another
// gateway registers again.
func (t *gatewayToken) deriveDigest() string {
	return digest.Sum(digest.PushToken, []any{int(t.gateway), t.token})
}
