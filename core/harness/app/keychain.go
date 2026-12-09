package app

import (
	"sync"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Keychain is the device's keychain as it changes: a Host given one reads the session token and its provider from it,
// and its writes and deletes change it, so a test sees the core sign out, or in again, and then call with what it
// holds. The core reads it from several goroutines, so it is safe for concurrent use.
type Keychain struct {
	mu       sync.Mutex
	token    string // "" for none
	provider string // "" for none
}

// NewKeychain returns a keychain holding token ("" for none) and no provider.
func NewKeychain(token string) *Keychain {
	return &Keychain{token: token}
}

// SeedKeychain returns a keychain holding token and provider, as a sign-in leaves it; "" for none of token
// holds neither.
func SeedKeychain(token string, provider corev1.SignInProvider) *Keychain {
	if token == "" {
		return &Keychain{}
	}
	return &Keychain{token: token, provider: provider.String()}
}

// ReadToken returns the session token the keychain holds, "" for none.
func (k *Keychain) ReadToken() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.token
}

// ReadProvider returns the session's provider as the core wrote it, "" for none.
func (k *Keychain) ReadProvider() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.provider
}

// writeToken changes the session token to token, "" to delete it.
func (k *Keychain) writeToken(token string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.token = token
}

// writeProvider changes the session's provider to provider, "" to delete it.
func (k *Keychain) writeProvider(provider string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.provider = provider
}
