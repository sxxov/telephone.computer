package spaces

import "errors"

// Why a call names something that is not there. Each is NotFound.
var (
	ErrNoInvite = errors.New("that invite is not for the email the caller signed in with, or has expired or been " +
		"revoked: ask for a new one")
	ErrNoLink    = errors.New("that invite link has expired or been replaced: ask for a new one")
	ErrNoRequest = errors.New("that person has no request to join waiting: they ask through the invite link")
)
