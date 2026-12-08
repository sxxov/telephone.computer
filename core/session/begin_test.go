package session

import (
	"errors"
	"io"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/shared/harness/stub"
)

// Only a native sign-in with Apple, Google or the dev provider begins. The web flow, a deletion's re-confirmation and
// an unnamed provider fail as unsupported, so the app sees the gap at once, and keep the attempt in progress as it was.
func TestOnlyANativeSignInWithAppleGoogleOrTheDevProviderBegins(t *testing.T) {
	t.Parallel()
	native := func(provider corev1.SignInProvider) *corev1.BeginSignInRequest {
		return &corev1.BeginSignInRequest{Provider: provider, Via: corev1.SignInVia_SIGN_IN_VIA_NATIVE,
			Purpose: corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN}
	}
	web := native(corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE)
	web.Via = corev1.SignInVia_SIGN_IN_VIA_WEB
	deletion := native(corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE)
	deletion.Purpose = corev1.SignInPurpose_SIGN_IN_PURPOSE_CONFIRM_DELETION
	for name, tc := range map[string]struct {
		req   *corev1.BeginSignInRequest
		begun bool
	}{
		"Apple":                     {req: native(corev1.SignInProvider_SIGN_IN_PROVIDER_APPLE), begun: true},
		"Google":                    {req: native(corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE), begun: true},
		"the web flow":              {req: web},
		"the dev provider":          {req: native(corev1.SignInProvider_SIGN_IN_PROVIDER_DEV), begun: true},
		"no provider":               {req: native(corev1.SignInProvider_SIGN_IN_PROVIDER_UNSPECIFIED)},
		"a deletion's confirmation": {req: deletion},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			sessions := makeSessions(t, stub.New(t).Transport, "", app.Host{}, io.Discard)
			before := &attempt{provider: corev1.SignInProvider_SIGN_IN_PROVIDER_APPLE, nonce: "held"}
			sessions.attempt = before
			begun, err := sessions.BeginSignIn(t.Context(), tc.req)
			if tc.begun {
				if err != nil || begun.GetNative().GetNonceDigest() == "" || sessions.attempt == before {
					t.Errorf("BeginSignIn = %v, %v, replacing the attempt: %t; want a digest, in a new attempt", begun,
						err, sessions.attempt != before)
				}
				return
			}
			if !errors.Is(err, errors.ErrUnsupported) || sessions.attempt != before {
				t.Errorf("BeginSignIn = %v, keeping the attempt: %t; want ErrUnsupported, keeping it", err,
					sessions.attempt == before)
			}
		})
	}
}
