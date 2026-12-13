package random

import (
	"encoding/base64"
	"testing"
)

// A token is tokenBytes of fresh randomness in unpadded base64url, 43 characters, so two are never the same.
func TestATokenIsFreshUnpaddedBase64URL(t *testing.T) {
	t.Parallel()
	first, err1 := MakeToken()
	second, err2 := MakeToken()
	if err1 != nil || err2 != nil {
		t.Fatal(err1, err2)
	}
	for _, token := range []string{first, second} {
		decoded, err := base64.RawURLEncoding.DecodeString(token)
		if err != nil || len(decoded) != tokenBytes || len(token) != 43 {
			t.Errorf("MakeToken = %d characters decoding to %d bytes, %v; want 43 decoding to %d", len(token),
				len(decoded), err, tokenBytes)
		}
	}
	if first == second {
		t.Error("two tokens are the same")
	}
}
