// Package app is the app, as the core meets it in the core's tests: through PlatformHost (RFC §5.5), its answers built
// from the generated types, through the generated client; and through AccountService, its one set of link screens,
// which link an account by the generic steps alone (link.go).
package app

import (
	"errors"
	"fmt"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// ErrLocked is a keychain the app cannot read, as before the device's first unlock.
var ErrLocked = errors.New("the keychain is locked")

// ErrNoZone is a host that does not answer ReadTimeZone, as an app that has not implemented it.
var ErrNoZone = errors.New("the host does not answer ReadTimeZone")

// ErrDeadlineFails is a host that fails ReadBackgroundDeadline, as an OS read that throws.
var ErrDeadlineFails = errors.New("the host's ReadBackgroundDeadline fails")

// Host answers the platform host's calls as the app does: the session token, or none, or a keychain it cannot read,
// or, as no app should, an answer with no outcome; the device's time zone, UTC unless it names one, or no answer; and
// the background deadline the OS states, none unless Deadline is set, or a read that fails, or one that waits until
// Stall is closed and then states none, as a main thread that never comes free. A test that sets Stall closes it before
// it ends, so no answer outlives a synctest bubble.
// Keep, when set, takes each write of the session token, and its delete as "", as the keychain would: its error fails
// the call. Keychain, when set, holds the token in Token's place, and the session's provider: each read answers what
// it holds, and each write or delete Keep takes changes it. Without a Keychain the provider reads as none. Without
// either a write or a delete answers done, and keeps nothing.
type Host struct {
	Token    string // "" for none
	Locked   bool
	Unset    bool
	Zone     string
	NoZone   bool
	Keep     func(token string) error
	Keychain *Keychain

	Deadline      time.Time // zero for none
	DeadlineFails bool
	Stall         chan struct{}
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
		return h.keepSecret(write.GetSecret(), write.GetValue(), &corev1.WriteSecretResponse{})
	case corev1.PlatformHostServiceDeleteSecretProcedure:
		del := &corev1.DeleteSecretRequest{}
		if err := proto.Unmarshal(req, del); err != nil {
			return nil, err
		}
		return h.keepSecret(del.GetSecret(), "", &corev1.DeleteSecretResponse{})
	case corev1.PlatformHostServiceReadSecretProcedure:
		read := &corev1.ReadSecretRequest{}
		if err := proto.Unmarshal(req, read); err != nil {
			return nil, err
		}
		value := h.readSecret(read.GetSecret())
		switch {
		case h.Locked:
			return nil, ErrLocked
		case h.Unset:
			return proto.Marshal(&corev1.ReadSecretResponse{})
		case value == "":
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
			})
		}
		return proto.Marshal(&corev1.ReadSecretResponse{
			Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: value}},
		})
	case corev1.PlatformHostServiceReadTimeZoneProcedure:
		if h.NoZone {
			return nil, ErrNoZone
		}
		zone := h.Zone
		if zone == "" {
			zone = "UTC"
		}
		return proto.Marshal(&corev1.ReadTimeZoneResponse{Name: zone})
	case corev1.PlatformHostServiceReadBackgroundDeadlineProcedure:
		return h.readBackgroundDeadline()
	}
	return nil, fmt.Errorf("the tests' host does not answer %s", procedure)
}

// readBackgroundDeadline answers ReadBackgroundDeadline as the fields say, encoded.
func (h Host) readBackgroundDeadline() ([]byte, error) {
	switch {
	case h.Stall != nil:
		<-h.Stall
		return proto.Marshal(&corev1.ReadBackgroundDeadlineResponse{})
	case h.DeadlineFails:
		return nil, ErrDeadlineFails
	case h.Deadline.IsZero():
		return proto.Marshal(&corev1.ReadBackgroundDeadlineResponse{})
	}
	return proto.Marshal(&corev1.ReadBackgroundDeadlineResponse{Deadline: timestamppb.New(h.Deadline)})
}

// readSecret returns what the host holds of secret, "" for none.
func (h Host) readSecret(secret corev1.Secret) string {
	switch {
	case secret == corev1.Secret_SECRET_SESSION_PROVIDER && h.Keychain != nil:
		return h.Keychain.ReadProvider()
	case secret == corev1.Secret_SECRET_SESSION_PROVIDER:
		return ""
	case h.Keychain != nil:
		return h.Keychain.ReadToken()
	}
	return h.Token
}

// keepSecret writes value as secret, "" to delete it: the token through Keep, then into the Keychain; the provider
// into the Keychain alone.
func (h Host) keepSecret(secret corev1.Secret, value string, done proto.Message) ([]byte, error) {
	if secret == corev1.Secret_SECRET_SESSION_PROVIDER {
		if h.Keychain != nil {
			h.Keychain.writeProvider(value)
		}
		return proto.Marshal(done)
	}
	if h.Keep != nil {
		if err := h.Keep(value); err != nil {
			return nil, err
		}
	}
	if h.Keychain != nil {
		h.Keychain.writeToken(value)
	}
	return proto.Marshal(done)
}
