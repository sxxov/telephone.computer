package config

import (
	"crypto/rsa"
	"encoding/json"
	"errors"
	"strings"

	"telephone.computer/shared/sensitive"
)

// The outside services the server reports to and rings devices through, as their variables configure them.

// ServiceAccount is a Google service account the server calls Google's APIs as: Play's Developer API (Billing's
// Play) and FCM's. Its tokens come from Google's token endpoint, for assertions its key signs (server/google).
type ServiceAccount struct {
	// Email is the account's address, which its tokens are issued to: an identifier.
	Email string
	// Key is its private key, a PKCS #8 PEM of an RSA key. Only server/google reveals it.
	Key sensitive.Secret
}

// keyFile is what Load reads of a service account's JSON key file, as the Google Cloud console gives one out.
type keyFile struct {
	Type        string `json:"type"`
	ProjectID   string `json:"project_id"`
	ClientEmail string `json:"client_email"`
	PrivateKey  string `json:"private_key"`
}

// parseServiceAccount reads a service account's key file, and the project it names. It refuses a file that is not a
// service account's, names no address, or holds no RSA key that PrivateKey parses: the one check of a Google key, so
// that every key a ServiceAccount holds signs.
func parseServiceAccount(v string) (ServiceAccount, string, error) {
	var file keyFile
	if err := json.Unmarshal([]byte(v), &file); err != nil {
		return ServiceAccount{}, "", err
	}
	key, err := ParseStoreKey(file.PrivateKey)
	if _, ok := key.(*rsa.PrivateKey); err == nil && (!ok || file.Type != "service_account" ||
		!strings.Contains(file.ClientEmail, "@")) {
		err = errors.New("not a service account's RSA key")
	}
	if err != nil {
		return ServiceAccount{}, "", err
	}
	return ServiceAccount{Email: file.ClientEmail, Key: sensitive.NewSecret(file.PrivateKey)}, file.ProjectID, nil
}
