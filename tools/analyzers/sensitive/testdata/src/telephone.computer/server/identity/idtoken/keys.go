package idtoken

// A provider's key fields, which its consumer, decode (scope.Encoders), calls with what it parsed of the token: a
// call's result in a consumer's body holds what the call was handed, so the key id holds the token. A call through
// an unexported field of the package's struct runs the functions the package assigns to it, each followed; one set
// from a value the package does not show is not, and may take nothing revealed.

import (
	"log/slog"
	"net/url"

	"telephone.computer/shared/sensitive"
)

// Fetch is an exported function value: another package may set it to anything.
var Fetch func(kid string) (string, error)

// provider calls key, logged and loose with a token's key id.
type provider struct {
	key    func(kid string) (string, error)
	logged func(kid string) (string, error)
	loose  func(kid string) (string, error)
}

// keySet reads a key id as a map key, and keeps and logs nothing of it.
type keySet struct{ keys map[string]string }

func (s *keySet) key(kid string) (string, error) {
	if key, ok := s.keys[kid]; ok {
		return key, nil
	}
	return "", nil
}

// loggedSet logs the key id.
type loggedSet struct{}

func (loggedSet) key(kid string) (string, error) {
	slog.Info("key", "kid", kid) // want `a revealed secret goes where it may leave`
	return "", nil
}

// newProvider sets each field once: key and logged to the package's methods, loose from Fetch.
func newProvider(keys *keySet) provider {
	return provider{key: keys.key, logged: loggedSet{}.key, loose: Fetch}
}

// decode parses the token and hands each field its key id.
func (p provider) decode(token sensitive.Secret) error {
	u, err := url.Parse(sensitive.RevealSecret(token))
	if err != nil || p.key == nil {
		return err
	}
	if _, err := p.key(u.Fragment); err != nil {
		return err
	}
	if _, err := p.logged(u.Fragment); err != nil {
		return err
	}
	_, err = p.loose(u.Fragment) // want `a revealed secret goes where it may leave`
	return err
}
