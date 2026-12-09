package digest

import (
	"crypto/sha256"
	"encoding/base64"
)

// DerivePKCEChallenge uses the raw verifier bytes because the S256 encoding is fixed by RFC 7636.
func DerivePKCEChallenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
