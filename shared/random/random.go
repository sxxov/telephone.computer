// Package random makes the unguessable tokens the core and the server issue: a session token, a push endpoint's secret
// and a push challenge on the server; a sign-in's nonce, state and PKCE verifier, and a linked account's push reference
// on the core.
package random

import (
	"crypto/rand"
	"encoding/base64"
)

// tokenBytes is a token's size: 256 random bits, which unpadded base64url writes in 43 characters, the bound of the
// schema's push references and the least PKCE allows for a verifier.
const tokenBytes = 32

// MakeToken returns tokenBytes random bytes in unpadded base64url, which a URL's path, a header and every schema field
// that holds a token carry as they are.
func MakeToken() (string, error) {
	var b [tokenBytes]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b[:]), nil
}
