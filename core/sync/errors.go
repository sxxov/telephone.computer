package sync

import "errors"

var (
	// ErrSignedOut fails a call the device has no session for: the host's keychain holds no session token. A keychain
	// the host cannot read is the host's own error, never this one.
	ErrSignedOut = errors.New("the device is signed out: the keychain holds no session token")
	// errUnreachable ends a pass whose upload could not reach the server: the next would fail alike.
	errUnreachable = errors.New("the server cannot be reached")
)
