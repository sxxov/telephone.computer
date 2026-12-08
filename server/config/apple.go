package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"errors"
	"regexp"
)

// checkAppleKey refuses v unless it is a key Apple gives out for its servers' APIs to check what it signs: a .p8
// file, a PKCS #8 PEM of a P-256 key, which signs ES256.
func checkAppleKey(v string) error {
	key, err := ParsePrivateKey(v)
	if k, ok := key.(*ecdsa.PrivateKey); err == nil && (!ok || k.Curve != elliptic.P256()) {
		err = errors.New("not a P-256 key")
	}
	return err
}

// appleTeamOrKeyID is the form of the ids Apple gives a key and a developer team: 10 upper-case letters and digits.
var appleTeamOrKeyID = regexp.MustCompile(`^[A-Z0-9]{10}$`)

// checkAppleTeamOrKeyID refuses v unless it has the form of an id Apple gives a key or a team.
func checkAppleTeamOrKeyID(v string) error {
	if !appleTeamOrKeyID.MatchString(v) {
		return errors.New("not 10 upper-case letters and digits")
	}
	return nil
}
