package session

import (
	"context"
	"errors"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/identity/dev"
)

// errNoAnswer is a FinishSignIn that carries none of the platform's answers.
var errNoAnswer = errors.New("finish sign-in: the request carries no answer from the platform")

type finishOutcome struct {
	givenName string
	failure   corev1.SignInFailure
}

// FinishSignIn consumes the attempt so a retry starts with a fresh nonce.
func (s *Service) FinishSignIn(ctx context.Context, req *corev1.FinishSignInRequest) (*corev1.FinishSignInResponse,
	error,
) {
	windows, err := s.loadSync()
	if err != nil {
		return nil, err
	}
	client, err := windows.LoadClient()
	if err != nil {
		return nil, err
	}
	var outcome finishOutcome
	switch answer := req.GetResult().(type) {
	case *corev1.FinishSignInRequest_Native_:
		outcome, err = s.signInNatively(ctx, windows, client, answer.Native.GetIdToken(), answer.Native.GetGivenName())
	case *corev1.FinishSignInRequest_Canceled_:
		s.takeAttempt()
		outcome.failure = corev1.SignInFailure_SIGN_IN_FAILURE_CANCELED
	case *corev1.FinishSignInRequest_Web_:
		outcome, err = s.signInOnWeb(ctx, windows, client, answer.Web.GetCallbackUrl())
	default:
		return nil, errNoAnswer
	}
	if err != nil {
		return nil, err
	}
	if outcome.failure != corev1.SignInFailure_SIGN_IN_FAILURE_UNSPECIFIED {
		return &corev1.FinishSignInResponse{Outcome: &corev1.FinishSignInResponse_Failed_{
			Failed: &corev1.FinishSignInResponse_Failed{Reason: outcome.failure},
		}}, nil
	}
	return &corev1.FinishSignInResponse{Outcome: &corev1.FinishSignInResponse_SignedIn_{
		SignedIn: &corev1.FinishSignInResponse_SignedIn{GivenName: outcome.givenName},
	}}, nil
}

// The platform supplies the native credential's name so the core never decodes a token the app handed it.
// A dev token is signed here so the app needs no key.
func (s *Service) signInNatively(ctx context.Context, windows *coresync.Sync, client *coresync.Client, idToken,
	givenName string,
) (finishOutcome, error) {
	held := s.takeAttempt()
	if held == nil || held.web != nil {
		return finishOutcome{failure: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED}, nil
	}
	if held.provider == corev1.SignInProvider_SIGN_IN_PROVIDER_DEV {
		var signed bool
		if idToken, signed = s.signDevToken(held.nonce); !signed {
			return finishOutcome{failure: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED}, nil
		}
	}
	return signInWithIDToken(ctx, windows, client, held, idToken, givenName)
}

// signDevToken returns a dev provider token for the dev user (dev.Subject), issued now and embedding the digest of
// nonce, signed with the key Start held; false when Start held none, a build no dev:* task made, which no dev token
// signs in from. The key reaches no log or error.
func (s *Service) signDevToken(nonce string) (string, bool) {
	key := s.loadDevKey()
	if key == "" {
		return "", false
	}
	token, err := dev.Sign([]byte(key), dev.Subject, "", nonce, time.Now())
	return token, err == nil
}
