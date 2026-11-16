package hosttest_test

import (
	"errors"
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
