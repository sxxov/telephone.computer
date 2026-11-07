// Package idtoken checks a sign-in's ID token: verify is the sign-in's secrets' one consumer (scope.Encoders).
package idtoken

import (
	"log/slog"

	"telephone.computer/shared/sensitive"
)

// verify's body is not read: it is the one place the token and the nonce are revealed.
func verify(token, nonce sensitive.Secret) bool {
	return sensitive.RevealSecret(token) != "" && sensitive.RevealSecret(nonce) != ""
}

// Check hands verify the secrets as they came.
func Check(token, nonce sensitive.Secret) bool { return verify(token, nonce) }

func Logged(token sensitive.Secret) {
	slog.Info("sign-in", "token", sensitive.RevealSecret(token)) // want `a revealed secret goes where it may leave`
}
