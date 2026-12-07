package sync

import "errors"

var (
	// ErrNoServer fails a read of the core's server client while Start named no server (StartRequest.server_url): the
	// core then has no session to start or end, and the app's root reads NO_SERVER.
	ErrNoServer = errors.New("the core names no server")
	// ErrSignedOut fails a call the device has no session for: the host's keychain holds no session token. A keychain
	// the host cannot read is the host's own error, never this one.
	ErrSignedOut = errors.New("the device is signed out: the keychain holds no session token")
	// errSessionRefused fails a call our server refused as signed out (the SignedOut detail): the device was revoked,
	// signed out elsewhere, or deleted with its account. It wraps the server's error, whose code still decides the
	// call's own handling; Run ends the session (endRefusedSession).
	errSessionRefused = errors.New("our server refused the session")
	// errNoOutcome fails a read of a secret the host answered with no outcome, neither the value nor its absence.
	errNoOutcome = errors.New("the host's answer to a secret's read has no outcome")
	// errUnreachable ends a pass whose upload could not reach the server: the next would fail alike.
	errUnreachable = errors.New("the server cannot be reached")
)
