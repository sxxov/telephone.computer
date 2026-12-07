package app

import "sync"

// Keychain is the device's keychain as it changes: a Host given one reads the session token from it, and its writes
// and deletes change it, so a test sees the core sign out, or in again, and then call with what it holds. The core reads
// it from several goroutines, so it is safe for concurrent use.
type Keychain struct {
	mu    sync.Mutex
	token string // "" for none
}

// NewKeychain returns a keychain holding token ("" for none).
func NewKeychain(token string) *Keychain {
	return &Keychain{token: token}
}

// ReadToken returns the session token the keychain holds, "" for none.
func (k *Keychain) ReadToken() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.token
}

// writeToken changes the session token to token, "" to delete it.
func (k *Keychain) writeToken(token string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.token = token
}
