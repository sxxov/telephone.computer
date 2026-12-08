package session

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/digest"
)

// nonceBytes is the randomness of each attempt's nonce, whose base64url SignIn takes within
// apiv1.SignInRequest_NonceMinLen and apiv1.SignInRequest_NonceMaxLen.
const nonceBytes = 32

// BeginSignIn starts an attempt to sign in with req's provider through the platform's native credential API, in
// place of any attempt before it, whose ID token then fails at our server. It makes the attempt's nonce, nonceBytes
// of randomness in base64url, keeps it in memory, and answers its digest (digest.SignInNonce), which the platform asks
// the provider to embed. The nonce itself never leaves the core but in our server's SignIn. Only a native sign-in
// with Apple, Google or the dev provider begins: any other request, the web flow and a deletion's re-confirmation
// among them, fails with errors.ErrUnsupported and leaves the attempt in progress as it was. A dev attempt has no
// platform credential to wait for: its FinishSignIn signs the token itself (signInNatively), so the app needs no key.
func (s *Service) BeginSignIn(_ context.Context, req *corev1.BeginSignInRequest) (*corev1.BeginSignInResponse, error) {
	if _, err := s.loadSync(); err != nil {
		return nil, err
	}
	switch {
	case req.GetVia() != corev1.SignInVia_SIGN_IN_VIA_NATIVE,
		req.GetPurpose() != corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN,
		req.GetProvider() != corev1.SignInProvider_SIGN_IN_PROVIDER_APPLE &&
			req.GetProvider() != corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE &&
			req.GetProvider() != corev1.SignInProvider_SIGN_IN_PROVIDER_DEV:
		return nil, errors.ErrUnsupported
	}
	random := make([]byte, nonceBytes)
	if _, err := rand.Read(random); err != nil {
		return nil, err
	}
	begun := &attempt{provider: req.GetProvider(), nonce: base64.RawURLEncoding.EncodeToString(random)}
	s.mu.Lock()
	s.attempt = begun
	s.mu.Unlock()
	return &corev1.BeginSignInResponse{Flow: &corev1.BeginSignInResponse_Native_{
		Native: &corev1.BeginSignInResponse_Native{NonceDigest: digest.Sum(digest.SignInNonce, begun.nonce)},
	}}, nil
}
