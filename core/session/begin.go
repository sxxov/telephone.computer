package session

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/random"
)

// BeginSignIn keeps the nonce in memory until SignIn so the platform can give the provider its digest alone.
// Unsupported requests leave the current attempt in place.
func (s *Service) BeginSignIn(_ context.Context, req *corev1.BeginSignInRequest) (*corev1.BeginSignInResponse, error) {
	if _, err := s.loadSync(); err != nil {
		return nil, err
	}
	provider := req.GetProvider()
	native := req.GetVia() == corev1.SignInVia_SIGN_IN_VIA_NATIVE &&
		(provider == corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE ||
			provider == corev1.SignInProvider_SIGN_IN_PROVIDER_APPLE ||
			provider == corev1.SignInProvider_SIGN_IN_PROVIDER_DEV)
	web := req.GetVia() == corev1.SignInVia_SIGN_IN_VIA_WEB && provider == corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE
	if req.GetPurpose() != corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN || (!native && !web) {
		return nil, errors.ErrUnsupported
	}
	nonce, err := random.MakeToken()
	if err != nil {
		return nil, err
	}
	begun := &attempt{provider: provider, nonce: nonce}
	nonceDigest := digest.Sum(digest.SignInNonce, nonce)
	var answer *corev1.BeginSignInResponse
	if web {
		answer, err = s.beginWebSignIn(begun, nonceDigest)
		if err != nil {
			return nil, err
		}
	} else {
		answer = &corev1.BeginSignInResponse{Flow: &corev1.BeginSignInResponse_Native_{
			Native: &corev1.BeginSignInResponse_Native{NonceDigest: nonceDigest},
		}}
	}
	s.mu.Lock()
	s.attempt = begun
	s.mu.Unlock()
	return answer, nil
}
