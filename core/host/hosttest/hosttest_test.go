package hosttest_test

import (
	"errors"
	"slices"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/host/hosttest"
)

// The host answers each read of the session token, and of the time zone, as its fields say.
func TestHostAnswersAsItsFieldsSay(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		host    hosttest.Host
		token   string // found
		missing bool
		err     error
		zone    string
		zoneErr error
	}{
		"signed in":            {host: hosttest.Host{Token: "t"}, token: "t", zone: "UTC"},
		"signed out":           {host: hosttest.Host{}, missing: true, zone: "UTC"},
		"locked":               {host: hosttest.Host{Token: "t", Locked: true}, err: hosttest.ErrLocked, zone: "UTC"},
		"no outcome":           {host: hosttest.Host{Token: "t", Unset: true}, zone: "UTC"},
		"in a zone it names":   {host: hosttest.Host{Token: "t", Zone: "Asia/Kuala_Lumpur"}, token: "t", zone: "Asia/Kuala_Lumpur"},
		"signed out elsewhere": {host: hosttest.Host{Zone: "Europe/London"}, missing: true, zone: "Europe/London"},
		"naming no zone":       {host: hosttest.Host{Token: "t", NoZone: true}, token: "t", zoneErr: hosttest.ErrNoZone},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			client := tc.host.Client()
			read, err := client.ReadSecret(t.Context(), &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
			if !errors.Is(err, tc.err) || read.GetFound().GetValue() != tc.token || (read.GetMissing() != nil) != tc.missing {
				t.Errorf("ReadSecret = %v, %v; want token %q, missing %t, error %v", read, err, tc.token, tc.missing, tc.err)
			}
			zone, err := client.TimeZone(t.Context(), &corev1.TimeZoneRequest{})
			if !errors.Is(err, tc.zoneErr) || zone.GetName() != tc.zone {
				t.Errorf("TimeZone = %v, %v; want %q, error %v", zone, err, tc.zone, tc.zoneErr)
			}
		})
	}
}

// errFull is a keychain that takes no write.
var errFull = errors.New("the keychain takes no write")

// The host hands each write of the session token, and its delete as "", to Keep, and fails the call with its error;
// without Keep it answers each done.
func TestHostKeepsTheTokenItIsGiven(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		keep func(*[]string) func(string) error
		err  error
		kept []string
	}{
		"kept": {keep: func(kept *[]string) func(string) error {
			return func(token string) error { *kept = append(*kept, token); return nil }
		}, kept: []string{"t-2", ""}},
		"refused":     {keep: func(*[]string) func(string) error { return func(string) error { return errFull } }, err: errFull},
		"not watched": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var kept []string
			host := hosttest.Host{Token: "t"}
			if tc.keep != nil {
				host.Keep = tc.keep(&kept)
			}
			client := host.Client()
			_, err1 := client.WriteSecret(t.Context(),
				&corev1.WriteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN, Value: "t-2"})
			_, err2 := client.DeleteSecret(t.Context(), &corev1.DeleteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
			if !errors.Is(err1, tc.err) || !errors.Is(err2, tc.err) || !slices.Equal(kept, tc.kept) {
				t.Errorf("WriteSecret, DeleteSecret = %v, %v, keeping %q; want error %v, keeping %q", err1, err2, kept,
					tc.err, tc.kept)
			}
		})
	}
}
