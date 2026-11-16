// Package hosttest is the app, as the core meets it through PlatformHost (RFC §5.5), in the core's tests: its answers
// built from the generated types, through the generated client.
package hosttest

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
type Host struct {
	Token  string // "" for none
	Locked bool
	Unset  bool
	Zone   string
	NoZone bool
}

// Client is h through the generated client, as the core calls the app.
func (h Host) Client() corev1.PlatformHostService {
	return corev1.NewPlatformHostServiceClient(h.Call)
}

// Call answers a platform host method as the app's host does across the binding, encoded.
func (h Host) Call(procedure string, _ []byte) ([]byte, error) {
	switch procedure {
	case corev1.PlatformHostServiceReadSecretProcedure:
		switch {
		case h.Locked:
			return nil, ErrLocked
		case h.Unset:
			return proto.Marshal(&corev1.ReadSecretResponse{})
		case h.Token == "":
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
			})
		}
		return proto.Marshal(&corev1.ReadSecretResponse{
			Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: h.Token}},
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
