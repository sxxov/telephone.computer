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

// provider calls key, logged, loose, Exported and read with a token's key id. Exported and read are set to a method
// of the package's, as key is, but neither is followed: another package may set an exported field, and a field read as a value may be
// run by what it is handed to.
type provider struct {
	key      func(kid string) (string, error)
	logged   func(kid string) (string, error)
	loose    func(kid string) (string, error)
	Exported func(kid string) (string, error)
	read     func(kid string) (string, error)
}

// readKey hands on the read field as a value.
func (p provider) readKey() func(kid string) (string, error) { return p.read }

// keySet reads a key id as a map key, and keeps and logs nothing of it.
type keySet struct{ keys map[string]string }

func (s *keySet) key(kid string) (string, error) {
	if key, ok := s.keys[kid]; ok {
		return key, nil
	}
	return "", nil
}

// probe reads a key id as key does, for the fields that are not followed: it is its own method, so that their calls
// do not open key's parameter.
func (s *keySet) probe(kid string) (string, error) { return s.keys[kid], nil }

// loggedSet logs the key id.
type loggedSet struct{}

func (loggedSet) key(kid string) (string, error) {
	slog.Info("key", "kid", kid) // want `a revealed secret goes where it may leave`
	return "", nil
}

// newProvider sets each field once: loose from Fetch, the rest to the package's methods.
func newProvider(keys *keySet) provider {
	return provider{key: keys.key, logged: loggedSet{}.key, loose: Fetch, Exported: keys.probe, read: keys.probe}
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
	if _, err := p.Exported(u.Fragment); err != nil { // want `a revealed secret goes where it may leave`
		return err
	}
	if _, err := p.read(u.Fragment); err != nil { // want `a revealed secret goes where it may leave`
		return err
	}
	_, err = p.loose(u.Fragment) // want `a revealed secret goes where it may leave`
	return err
}
