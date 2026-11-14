package identity_test

import (
	"database/sql"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/idtoken"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
)

// A sign-in keeps the digest of the email its provider verified, never the address, and a later sign-in with another
// email, or none, replaces it: an invite matches the email the person last signed in with. The user's state version
// moves when it changes, since the invites GetState shows them follow it.
func TestSignInKeepsTheEmailItsProviderVerified(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, f := t.Context(), control.Open(t)
		s := serve(f, logtest.New(t))
		var last int64
		for i, step := range []struct {
			name, email, kept string
			moves             bool
		}{
			{"the first sign-in with an email", "Ana@Example.com", identity.EmailDigest("ana@example.com"), true},
			{"a sign-in with it again", "ana@example.com", identity.EmailDigest("ana@example.com"), false},
			{"a sign-in with another", "ana@work.example", identity.EmailDigest("ana@work.example"), true},
			{"a sign-in with none", "", "", true},
		} {
			time.Sleep(time.Second)
			nonce := nonce(i)
			token, err := idtoken.SignDevWith(devKey, "ana", step.email, nonce, time.Now())
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.SignIn(ctx, apiv1server.SignInRequest{
				Provider: apiv1.Provider_PROVIDER_DEV, IdToken: sensitive.NewSecret(token), Nonce: sensitive.NewSecret(nonce),
				Device: apiv1server.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"},
			}); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			var kept string
			var version int64
			if err := f.Read(ctx, func(tx *sql.Tx) error {
				if err := tx.QueryRowContext(ctx, "SELECT email_digest FROM users").Scan(&kept); err != nil {
					return err
				}
				return tx.QueryRowContext(ctx, "SELECT coalesce(max(version), 0) FROM state_versions").Scan(&version)
			}); err != nil {
				t.Fatal(err)
			}
			if kept != step.kept || (version != last) != step.moves {
				t.Errorf("after %s, control.db keeps %q at version %d (from %d); want %q, moved: %v", step.name, kept,
					version, last, step.kept, step.moves)
			}
			last = version
			rows, err := dump(f)
			if err != nil {
				t.Fatal(err)
			}
			if step.email != "" && strings.Contains(strings.ToLower(rows), strings.ToLower(step.email)) {
				t.Errorf("control.db holds the address itself:\n%s", rows)
			}
		}
	})
}
