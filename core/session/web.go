package session

import (
	"context"
	"errors"
	"net/url"
	"strings"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/session/oidc"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/digest"
)

const (
	googleAuthorize    = "https://accounts.google.com/o/oauth2/v2/auth"
	googleCallbackPath = "/oauth2callback"
)

type webAttempt struct {
	clientID    string
	redirectURI string
	state       string
	verifier    string
}

func (s *Service) beginWebSignIn(begun *attempt, nonceDigest string) (*corev1.BeginSignInResponse, error) {
	identity := s.loadIdentity()
	clientID, scheme := identity.GetGoogleIosClientId(), identity.GetGoogleRedirectScheme()
	if clientID == "" || scheme == "" {
		return nil, errors.ErrUnsupported
	}
	state, err := makeAttemptSecret()
	if err != nil {
		return nil, err
	}
	verifier, err := makeAttemptSecret()
	if err != nil {
		return nil, err
	}
	begun.web = &webAttempt{
		clientID: clientID, redirectURI: scheme + ":" + googleCallbackPath, state: state, verifier: verifier,
	}
	params := url.Values{
		"client_id":             {clientID},
		"redirect_uri":          {begun.web.redirectURI},
		"response_type":         {"code"},
		"scope":                 {"openid profile"},
		"code_challenge_method": {"S256"},
		"code_challenge":        {digest.DerivePKCEChallenge(verifier)},
		"nonce":                 {nonceDigest},
		"state":                 {state},
	}
	return &corev1.BeginSignInResponse{Flow: &corev1.BeginSignInResponse_Web_{
		Web: &corev1.BeginSignInResponse_Web{AuthorizationUrl: googleAuthorize + "?" + params.Encode(), CallbackScheme: scheme},
	}}, nil
}

func (s *Service) signInOnWeb(ctx context.Context, windows *coresync.Sync, client *coresync.Client, callback string) (
	finishOutcome, error,
) {
	held := s.takeAttempt()
	if held == nil || held.web == nil {
		return finishOutcome{failure: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED}, nil
	}
	web := held.web
	code := readCallbackCode(callback, web)
	if code == "" {
		return finishOutcome{failure: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED}, nil
	}
	token, name, err := s.provider.ExchangeGoogle(ctx, web.clientID, web.redirectURI, code, web.verifier)
	if ctx.Err() != nil {
		return finishOutcome{}, context.Cause(ctx)
	}
	switch err.(type) {
	case nil:
		return finishSignIn(ctx, windows, client, held, token, name)
	case oidc.Refusal:
		return finishOutcome{failure: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED}, nil
	default:
		return finishOutcome{failure: corev1.SignInFailure_SIGN_IN_FAILURE_UNREACHABLE}, nil
	}
}

func readCallbackCode(callback string, web *webAttempt) string {
	redirectURI, rawQuery, _ := strings.Cut(callback, "?")
	if redirectURI != web.redirectURI || strings.Contains(rawQuery, "#") {
		return ""
	}
	query, err := url.ParseQuery(rawQuery)
	if err != nil || query.Has("error") || len(query["state"]) != 1 || query.Get("state") != web.state ||
		len(query["code"]) != 1 {
		return ""
	}
	return query.Get("code")
}
