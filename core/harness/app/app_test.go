package app_test

import (
	"errors"
	"slices"
	"testing"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
)

// The host answers each read of the session token, and of the time zone, as its fields say.
func TestHostAnswersAsItsFieldsSay(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		host    app.Host
		token   string // found
		missing bool
		err     error
		zone    string
		zoneErr error
	}{
		"signed in":  {host: app.Host{Token: "t"}, token: "t", zone: "UTC"},
		"signed out": {host: app.Host{}, missing: true, zone: "UTC"},
		"locked":     {host: app.Host{Token: "t", Locked: true}, err: app.ErrLocked, zone: "UTC"},
		"no outcome": {host: app.Host{Token: "t", Unset: true}, zone: "UTC"},
		"in a zone it names": {host: app.Host{Token: "t", Zone: "Asia/Kuala_Lumpur"}, token: "t",
			zone: "Asia/Kuala_Lumpur"},
		"signed out elsewhere": {host: app.Host{Zone: "Europe/London"}, missing: true, zone: "Europe/London"},
		"naming no zone":       {host: app.Host{Token: "t", NoZone: true}, token: "t", zoneErr: app.ErrNoZone},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			client := tc.host.Serve()
			read, err := client.ReadSecret(t.Context(), &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
			if !errors.Is(err, tc.err) || read.GetFound().GetValue() != tc.token || (read.GetMissing() != nil) != tc.missing {
				t.Errorf("ReadSecret = %v, %v; want token %q, missing %t, error %v", read, err, tc.token, tc.missing, tc.err)
			}
			zone, err := client.ReadTimeZone(t.Context(), &corev1.ReadTimeZoneRequest{})
			if !errors.Is(err, tc.zoneErr) || zone.GetName() != tc.zone {
				t.Errorf("ReadTimeZone = %v, %v; want %q, error %v", zone, err, tc.zone, tc.zoneErr)
			}
		})
	}
}

// The host answers ReadBackgroundDeadline as its fields say: none, the deadline it names, a failure, or, once Stall is
// closed, none.
func TestHostStatesTheBackgroundDeadlineItsFieldsSay(t *testing.T) {
	t.Parallel()
	stated := time.Date(2026, 12, 19, 10, 0, 29, 0, time.UTC)
	released := make(chan struct{})
	close(released)
	for name, tc := range map[string]struct {
		host     app.Host
		deadline time.Time
		err      error
	}{
		"stating none":          {host: app.Host{}},
		"stating one":           {host: app.Host{Deadline: stated}, deadline: stated},
		"failing":               {host: app.Host{DeadlineFails: true}, err: app.ErrDeadlineFails},
		"stalled then let go":   {host: app.Host{Stall: released}},
		"stalled over a stated": {host: app.Host{Stall: released, Deadline: stated}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := tc.host.Serve().ReadBackgroundDeadline(t.Context(), &corev1.ReadBackgroundDeadlineRequest{})
			var deadline time.Time
			if got.GetDeadline() != nil {
				deadline = got.GetDeadline().AsTime()
			}
			if !errors.Is(err, tc.err) || !deadline.Equal(tc.deadline) {
				t.Errorf("ReadBackgroundDeadline = %v, %v; want %v, error %v", got, err, tc.deadline, tc.err)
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
		"refused": {keep: func(*[]string) func(string) error { return func(string) error { return errFull } },
			err: errFull},
		"not watched": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var kept []string
			host := app.Host{Token: "t"}
			if tc.keep != nil {
				host.Keep = tc.keep(&kept)
			}
			client := host.Serve()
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

// A host with a keychain answers each read with what the keychain holds, which each write and delete the keychain
// takes changes, and a write Keep refuses leaves as it was.
func TestHostWithAKeychainReadsWhatItWasLastGiven(t *testing.T) {
	t.Parallel()
	refuse := false
	keychain := app.NewKeychain("t")
	client := app.Host{Keychain: keychain, Keep: func(string) error {
		if refuse {
			return errFull
		}
		return nil
	}}.Serve()
	read := func() string {
		got, err := client.ReadSecret(t.Context(), &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
		if err != nil {
			t.Fatal(err)
		}
		if got.GetMissing() != nil {
			return ""
		}
		return got.GetFound().GetValue()
	}
	var seen []string
	seen = append(seen, read())
	if _, err := client.DeleteSecret(t.Context(),
		&corev1.DeleteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN}); err != nil {
		t.Fatal(err)
	}
	seen = append(seen, read())
	if _, err := client.WriteSecret(t.Context(),
		&corev1.WriteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN, Value: "t-2"}); err != nil {
		t.Fatal(err)
	}
	seen = append(seen, read())
	refuse = true
	if _, err := client.DeleteSecret(t.Context(),
		&corev1.DeleteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN}); !errors.Is(err, errFull) {
		t.Fatalf("a delete the keychain refuses: %v; want %v", err, errFull)
	}
	seen = append(seen, read(), keychain.ReadToken())
	if want := []string{"t", "", "t-2", "t-2", "t-2"}; !slices.Equal(seen, want) {
		t.Errorf("the reads saw %q; want %q", seen, want)
	}
}
