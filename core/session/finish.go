package session

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/identity/dev"
)

// errNoAnswer is a FinishSignIn that carries none of the platform's answers.
var errNoAnswer = errors.New("finish sign-in: the request carries no answer from the platform")

// FinishSignIn ends the attempt in progress with the platform's answer, so a retry begins again. A native ID token
// goes to our server with the attempt's nonce (signInNatively); a dev attempt's native answer carries none, and the
// core signs one; the person backing out answers CANCELED. A web callback fails with errors.ErrUnsupported, as
// BeginSignIn never begins that flow.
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
	switch answer := req.GetResult().(type) {
	case *corev1.FinishSignInRequest_Native_:
		return s.signInNatively(ctx, windows, client, answer.Native.GetIdToken(), answer.Native.GetGivenName())
	case *corev1.FinishSignInRequest_Canceled_:
		s.takeAttempt()
		return &corev1.FinishSignInResponse{Outcome: &corev1.FinishSignInResponse_Failed_{
			Failed: &corev1.FinishSignInResponse_Failed{Reason: corev1.SignInFailure_SIGN_IN_FAILURE_CANCELED},
		}}, nil
	case *corev1.FinishSignInRequest_Web_:
		return nil, errors.ErrUnsupported
	}
	return nil, errNoAnswer
}

// signInNatively sends our server's SignIn the platform's idToken with the attempt's nonce, through client, which names
// Start's device; then starts the session our server issued beside the attempt's provider (StartSession), and answers
// givenName, the name the platform's credential carried: the core never reads a token the app handed it. A dev
// attempt sends a token the core signs with Start's dev key in place of idToken (signDevToken), so no app holds one;
// a core with no key sends nothing and answers REFUSED. With no attempt in progress it sends nothing and answers
// REFUSED, as our server would refuse a nonce the token does not embed. A failed SignIn answers why
// (readSignInFailure) and leaves the keychain as it was. It logs nothing: our server's answer is to a request that
// carried the ID token, and the answer tells the app why.
func (s *Service) signInNatively(ctx context.Context, windows *coresync.Sync, client *coresync.Client, idToken,
	givenName string,
) (*corev1.FinishSignInResponse, error) {
	held := s.takeAttempt()
	reason := corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED
	if held != nil && held.provider == corev1.SignInProvider_SIGN_IN_PROVIDER_DEV {
		var signed bool
		if idToken, signed = s.signDevToken(held.nonce); !signed {
			held = nil // nothing to send: REFUSED, as with no attempt
		}
	}
	if held != nil {
		token, err := client.SignIn(ctx, held.provider, idToken, held.nonce)
		if err == nil {
			if err := windows.StartSession(ctx, token, held.provider); err != nil {
				return nil, err
			}
			return &corev1.FinishSignInResponse{Outcome: &corev1.FinishSignInResponse_SignedIn_{
				SignedIn: &corev1.FinishSignInResponse_SignedIn{GivenName: givenName},
			}}, nil
		}
		if ctx.Err() != nil {
			return nil, context.Cause(ctx)
		}
		reason = readSignInFailure(err)
	}
	return &corev1.FinishSignInResponse{Outcome: &corev1.FinishSignInResponse_Failed_{
		Failed: &corev1.FinishSignInResponse_Failed{Reason: reason},
	}}, nil
}

// readSignInFailure returns why a SignIn failed: REFUSED for our server's refusal of the token, its nonce or the
// request (the codes it refuses those with); UNREACHABLE for any other failure, a server that did not answer within
// the call's deadline or failed in itself included, since the person can only try again.
func readSignInFailure(err error) corev1.SignInFailure {
	switch connect.CodeOf(err) {
	case connect.CodeUnauthenticated, connect.CodeInvalidArgument, connect.CodePermissionDenied,
		connect.CodeFailedPrecondition:
		return corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED
	case connect.CodeCanceled, connect.CodeUnknown, connect.CodeDeadlineExceeded, connect.CodeNotFound,
		connect.CodeAlreadyExists, connect.CodeResourceExhausted, connect.CodeAborted, connect.CodeOutOfRange,
		connect.CodeUnimplemented, connect.CodeInternal, connect.CodeUnavailable, connect.CodeDataLoss:
	}
	return corev1.SignInFailure_SIGN_IN_FAILURE_UNREACHABLE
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
