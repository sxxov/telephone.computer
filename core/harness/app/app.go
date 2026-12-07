// Package app is the app, as the core meets it in the core's tests: through PlatformHost (RFC §5.5), its answers built
// from the generated types, through the generated client; and through AccountService, its one set of link screens,
// which link an account by the generic steps alone (link.go).
package app

import (
	"errors"
	"fmt"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// ErrLocked is a keychain the app cannot read, as before the device's first unlock.
var ErrLocked = errors.New("the keychain is locked")

// ErrNoZone is a host that does not answer TimeZone, as an app that has not implemented it.
var ErrNoZone = errors.New("the host does not answer TimeZone")

// Host answers the platform host's calls as the app does: the session token, or none, or a keychain it cannot read,
// or, as no app should, an answer with no outcome; and the device's time zone, UTC unless it names one, or no answer.
// Keep, when set, takes each write of the session token, and its delete as "", as the keychain would: its error fails
// the call. Keychain, when set, holds the token in Token's place: each read answers what it holds, and each write or
// delete Keep takes changes it. Without either a write or a delete answers done, and keeps nothing.
type Host struct {
	Token    string // "" for none
	Locked   bool
	Unset    bool
	Zone     string
	NoZone   bool
	Keep     func(token string) error
	Keychain *Keychain
}

// Serve is h through the generated client, as the core calls the app.
func (h Host) Serve() corev1.PlatformHostService {
	return corev1.NewPlatformHostServiceClient(h.Call)
}

// Call answers a platform host method as the app's host does across the binding, encoded.
func (h Host) Call(procedure string, req []byte) ([]byte, error) {
	switch procedure {
	case corev1.PlatformHostServiceWriteSecretProcedure:
		write := &corev1.WriteSecretRequest{}
		if err := proto.Unmarshal(req, write); err != nil {
			return nil, err
		}
		return h.keepToken(write.GetValue(), &corev1.WriteSecretResponse{})
	case corev1.PlatformHostServiceDeleteSecretProcedure:
		return h.keepToken("", &corev1.DeleteSecretResponse{})
	case corev1.PlatformHostServiceReadSecretProcedure:
		token := h.Token
		if h.Keychain != nil {
			token = h.Keychain.ReadToken()
		}
		switch {
		case h.Locked:
			return nil, ErrLocked
		case h.Unset:
			return proto.Marshal(&corev1.ReadSecretResponse{})
		case token == "":
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
			})
		}
		return proto.Marshal(&corev1.ReadSecretResponse{
			Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: token}},
		})
	case corev1.PlatformHostServiceTimeZoneProcedure:
		if h.NoZone {
			return nil, ErrNoZone
		}
		zone := h.Zone
		if zone == "" {
			zone = "UTC"
		}
		return proto.Marshal(&corev1.TimeZoneResponse{Name: zone})
	}
	return nil, fmt.Errorf("the tests' host does not answer %s", procedure)
}

func (h Host) keepToken(token string, done proto.Message) ([]byte, error) {
	if h.Keep != nil {
		if err := h.Keep(token); err != nil {
			return nil, err
		}
	}
	if h.Keychain != nil {
		h.Keychain.writeToken(token)
	}
	return proto.Marshal(done)
}
