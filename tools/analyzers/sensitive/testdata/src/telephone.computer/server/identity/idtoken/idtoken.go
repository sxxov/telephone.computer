// Package idtoken checks a sign-in's ID token: verify is the sign-in's secrets' one consumer (scope.Encoders).
package idtoken

import (
	"crypto/subtle"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"telephone.computer/shared/sensitive"
)

// last is a package variable, which outlives the call.
var last string

// heldSB and heldJSON are package variables whose fields a consumer writes through another package's function.
var (
	heldSB   struct{ sb strings.Builder }
	heldJSON struct{ v string }
)

// claims is the package's own struct.
type claims struct{ nonce string }

// verify is the one place the token and the nonce are revealed. Its body is read as a consumer's: another package's
// function may take them as they are, and its results but an error may hold them; a sink, a package variable, a field
// of the package's struct and an error may not.
func verify(token, nonce sensitive.Secret) (bool, error) {
	if subtle.ConstantTimeCompare([]byte(sensitive.RevealSecret(token)), []byte(sensitive.RevealSecret(nonce))) == 1 {
		return sensitive.RevealSecret(token) != "", nil
	}
	cookie := &http.Cookie{Name: "token", Value: sensitive.RevealSecret(token)}
	cookie.Value = sensitive.RevealSecret(nonce)
	if cookie.Valid() == nil {
		return true, nil
	}
	// Another package's function may take it, a file's or standard error's too: caught only in review.
	_ = os.WriteFile("/tmp/r20", []byte(sensitive.RevealSecret(token)), 0o600)
	_, _ = os.Stderr.WriteString(sensitive.RevealSecret(token))
	heldSB.sb.WriteString(sensitive.RevealSecret(token))
	_ = json.Unmarshal([]byte(sensitive.RevealSecret(nonce)), &heldJSON.v)
	r23(sensitive.RevealSecret(token))                                          // the package's own helper is followed
	slog.Info("planted", "token", sensitive.RevealSecret(token))                // want `a revealed secret goes where it may leave`
	last = sensitive.RevealSecret(nonce)                                        // want `a revealed secret goes where it may leave`
	kept := claims{nonce: sensitive.RevealSecret(nonce)}                        // want `a revealed secret goes where it may leave`
	return kept.nonce == "", &os.PathError{Path: sensitive.RevealSecret(token)} // want `a revealed secret goes where it may leave`
}

// held logs what verify wrote into the package's fields.
func held() {
	slog.Info("x", "sb", heldSB.sb.String()) // want `a revealed secret goes where it may leave` `a revealed secret goes where it may leave`
	slog.Info("x", "json", heldJSON.v)       // want `a revealed secret goes where it may leave`
}

// Check hands verify the secrets as they came.
func Check(token, nonce sensitive.Secret) (bool, error) { return verify(token, nonce) }

func Logged(token sensitive.Secret) {
	slog.Info("sign-in", "token", sensitive.RevealSecret(token)) // want `a revealed secret goes where it may leave`
}

// R23 the consumer hands the token to a helper that logs it.
func r23(s string) { slog.Info("x", "v", s) } // want `a revealed secret goes where it may leave`
