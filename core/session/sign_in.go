package session

import (
	"context"

	"connectrpc.com/connect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
)

// The server verifies the ID token before the core stores its session or hands the provider's name to the app.
func signInWithIDToken(ctx context.Context, windows *coresync.Sync, client *coresync.Client, held *attempt, idToken,
	givenName string,
) (finishOutcome, error) {
	token, err := client.SignIn(ctx, held.provider, idToken, held.nonce)
	if err != nil {
		if ctx.Err() != nil {
			return finishOutcome{}, context.Cause(ctx)
		}
		return finishOutcome{failure: readSignInFailure(err)}, nil
	}
	if err := windows.StartSession(ctx, token, held.provider); err != nil {
		return finishOutcome{}, err
	}
	return finishOutcome{givenName: givenName}, nil
}

// An unavailable server and an internal server failure both leave the person free to try again.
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
