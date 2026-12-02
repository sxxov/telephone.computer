package push

import (
	"crypto/hmac"
	"crypto/sha256"
)

// Sign is a signature check: crypto/sha256 beside crypto/hmac is allowed.
func Sign(key, body []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write(body)
	return mac.Sum(nil)
}
