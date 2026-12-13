package session

import (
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
