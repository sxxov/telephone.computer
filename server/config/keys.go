package config

import (
	"crypto/x509"
	"encoding/pem"
	"errors"
)

// ParsePrivateKey parses a PKCS #8 PEM private key, as the stores' consoles, Google's service accounts and Apple's
// APNs give one out. Load checks each key with it, and that the key is the kind its user signs with, so a key a Config
// holds always parses: each user parses it again for each use, so no parsed key outlives the call.
func ParsePrivateKey(v string) (any, error) {
	block, _ := pem.Decode([]byte(v))
	if block == nil || block.Type != "PRIVATE KEY" {
		return nil, errors.New("not a PKCS #8 PEM private key")
	}
	return x509.ParsePKCS8PrivateKey(block.Bytes)
}
