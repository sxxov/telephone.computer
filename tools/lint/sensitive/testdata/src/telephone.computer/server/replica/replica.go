// Package replica signs the bucket's requests with its key, so it may read a secret: its consumer reveals it, and the
// flow rule follows a reveal anywhere else.
package replica

import (
	"errors"

	"telephone.computer/shared/sensitive"
)

// wrapCredentials is the secret key's one consumer (scope.Encoders): its body is read as a consumer's, so what it
// returns but an error may hold the key, and what it returns holds no secret the rule follows.
func wrapCredentials(id string, secret sensitive.Secret) func() (string, string) {
	return func() (string, string) { return id, sensitive.RevealSecret(secret) }
}

func Provider(id string, secret sensitive.Secret) func() (string, string) {
	return wrapCredentials(id, secret)
}

func Sign(key sensitive.Secret) string {
	return sensitive.RevealSecret(key) // want `a revealed secret goes where it may leave: only its consumer`
}

func Length(key sensitive.Secret) int { return len(sensitive.RevealSecret(key)) }

func Failed(key sensitive.Secret) error {
	return errors.New("bad key " + sensitive.RevealSecret(key)) // want `a revealed secret goes where it may leave`
}

type refused struct{ key string }

func (refused) Error() string { return "refused" }

// Refused's error holds the key, which leaves with it.
func Refused(key sensitive.Secret) error {
	return refused{key: sensitive.RevealSecret(key)} // want `a revealed secret goes where it may leave`
}
