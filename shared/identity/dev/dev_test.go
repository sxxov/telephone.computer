package dev

import (
	"errors"
	"testing"
	"time"
)

// A token Sign makes passes Check with the same key and nonce while it lasts, and names its subject; another key,
// another nonce, or a time past its expiry refuses it.
func TestCheckPassesOnlyTheTokenSignMadeForItsNonce(t *testing.T) {
	t.Parallel()
	key := []byte("0123456789abcdef0123456789abcdef")
	issued := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	token, err := Sign(key, Subject, "", "the-nonce", issued)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := Check(key, token, "the-nonce", issued.Add(time.Minute)); err != nil || got != Subject {
		t.Errorf("Check = %q, %v; want %q", got, err, Subject)
	}
	for name, tc := range map[string]struct {
		key   []byte
		nonce string
		at    time.Time
	}{
		"another key":     {key: []byte("fedcba9876543210fedcba9876543210"), nonce: "the-nonce", at: issued},
		"another nonce":   {key: key, nonce: "another-nonce", at: issued},
		"past its expiry": {key: key, nonce: "the-nonce", at: issued.Add(lifetime + leeway + time.Second)},
	} {
		if got, err := Check(tc.key, token, tc.nonce, tc.at); !errors.Is(err, ErrRefused) {
			t.Errorf("%s: Check = %q, %v; want ErrRefused", name, got, err)
		}
	}
}
