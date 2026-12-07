package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"errors"
)

// checkAppleKey refuses v unless it is a key Apple gives out for its servers' APIs to check what it signs: a .p8
// file, a PKCS #8 PEM of a P-256 key, which signs ES256.
func checkAppleKey(v string) error {
	key, err := ParseStoreKey(v)
	if k, ok := key.(*ecdsa.PrivateKey); err == nil && (!ok || k.Curve != elliptic.P256()) {
		err = errors.New("not a P-256 key")
	}
	return err
}
