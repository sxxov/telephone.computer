package session

import (
	"crypto/rand"
	"encoding/base64"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

type attempt struct {
	provider corev1.SignInProvider
	nonce    string
	web      *webAttempt
}

func (s *Service) takeAttempt() *attempt {
	s.mu.Lock()
	defer s.mu.Unlock()
	taken := s.attempt
	s.attempt = nil
	return taken
}

func makeAttemptSecret() (string, error) {
	// The encoding fits SignIn's nonce bounds and gives at least the 43 characters PKCE requires for its verifier.
	const attemptSecretBytes = 32
	var random [attemptSecretBytes]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(random[:]), nil
}
