package identity_test

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/apitest"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/replica/replicatest"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/sqltx"
)

// deleteAs is the request of a device deleting its account with a fresh dev token for subject, made with nonce.
func deleteAs(subject, nonce string) (apiv1server.DeleteAccountRequest, error) {
	token, err := idtoken.SignDev(devKey, subject+logtest.Sentinel, nonce, time.Now())
	return apiv1server.DeleteAccountRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: sensitive.NewSecret(token), Nonce: sensitive.NewSecret(nonce),
	}, err
}

// deleteAccount deletes the account of the session held, re-confirming with a fresh token for subject.
func deleteAccount(ctx context.Context, s *identity.Service, held, subject string, n int) error {
	ctx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.AuthServiceDeleteAccountProcedure, held)
	if err != nil {
		return err
	}
	req, err := deleteAs(subject, nonce(n))
	if err != nil {
		return err
	}
	_, err = s.DeleteAccount(ctx, req)
	return err
}

// userOf is the user whose session is held.
func userOf(ctx context.Context, s *identity.Service, held string) (string, error) {
	ctx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, held)
	if err != nil {
		return "", err
	}
	return session.CallerOf(ctx).User, nil
}

// join makes user a member of the Space space with role, creating the Space unless it exists, and gives each of
// user's devices a push registration: the rows a deletion's cascade must take.
func join(ctx context.Context, f *sqltx.File, space, user string, role apiv1.Role) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT INTO spaces (id, name, plan, created_at) VALUES (?, 'Team', 'team', 1)
			ON CONFLICT (id) DO NOTHING`, space); err != nil {
			return err
		}
		roles := map[apiv1.Role]string{apiv1.Role_ROLE_OWNER: "owner", apiv1.Role_ROLE_MEMBER: "member"}
		if _, err := tx.ExecContext(ctx, `INSERT INTO space_members (space_id, user_id, role, joined_at)
			VALUES (?, ?, ?, 1)`, space, user, roles[role]); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO push_registrations (device_id, gateway, token)
			SELECT id, 'fcm', 'token-' || id FROM devices WHERE user_id = ?`, user)
		return err
	})
}

// held counts what control.db holds of user beyond the deletion log: their users row, devices, push registrations
// and memberships.
func held(f *sqltx.File, user string) (int, error) {
	n := 0
	for _, c := range []struct{ table, where string }{
		{"users", "id = ?"},
		{"devices", "user_id = ?"},
		{"push_registrations", "device_id IN (SELECT id FROM devices WHERE user_id = ?)"},
		{"space_members", "user_id = ?"},
	} {
		m, err := count(f, c.table, c.where, user)
		if err != nil {
			return 0, err
		}
		n += m
	}
	return n, nil
}

// version is user's state version, 0 before their first.
func version(ctx context.Context, f *sqltx.File, user string) (v int64, err error) {
	err = f.Read(ctx, func(tx *sql.Tx) error {
		return tx.QueryRowContext(ctx, "SELECT coalesce(max(version), 0) FROM state_versions WHERE user_id = ?",
			user).Scan(&v)
	})
	return v, err
}

// logged reports whether the deletion log names user.
func logged(ctx context.Context, f *sqltx.File, user string) (bool, error) {
	var users []string
	err := f.Read(ctx, func(tx *sql.Tx) (err error) {
		users, err = controldb.New(tx).DeletedUsers(ctx)
		return err
	})
	for _, u := range users {
		if u == user {
			return true, err
		}
	}
	return false, err
}

// Deleting an account logs it and, in that one transaction, deletes everything control.db holds of it: every device,
// whose session ends at the commit, with its push registration, and every membership. Another member's rows stay, and
// their state moves, so they learn the member left.
func TestDeletingAnAccountSignsEveryDeviceOutAndLogsIt(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	f := control.Open(t)
	ctx := t.Context()
	s := serve(f, log)
	phone, err := signIn(ctx, s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	laptop, err := signIn(ctx, s, "ana", 2)
	if err != nil {
		t.Fatal(err)
	}
	other, err := signIn(ctx, s, "ben", 3)
	if err != nil {
		t.Fatal(err)
	}
	ana, err := userOf(ctx, s, phone)
	if err != nil {
		t.Fatal(err)
	}
	ben, err := userOf(ctx, s, other)
	if err != nil {
		t.Fatal(err)
	}
	if err := join(ctx, f, "space", ben, apiv1.Role_ROLE_OWNER); err != nil {
		t.Fatal(err)
	}
	if err := join(ctx, f, "space", ana, apiv1.Role_ROLE_MEMBER); err != nil {
		t.Fatal(err)
	}
	bens, err := held(f, ben)
	if err != nil {
		t.Fatal(err)
	}
	seen, err := version(ctx, f, ben)
	if err != nil {
		t.Fatal(err)
	}
	if err := deleteAccount(ctx, s, phone, "ana", 4); err != nil {
		t.Fatalf("DeleteAccount = %v", err)
	}
	for _, gone := range []string{phone, laptop} {
		if _, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, gone); !errors.Is(err,
			session.ErrSignIn) {
			t.Errorf("a deleted account's session = %v; want refused", err)
		}
	}
	if n, err := held(f, ana); err != nil || n != 0 {
		t.Errorf("control.db holds %d rows of the deleted account (%v); want none", n, err)
	}
	if ok, err := logged(ctx, f, ana); err != nil || !ok {
		t.Errorf("the deletion log names the deleted account: %t (%v); want it to", ok, err)
	}
	if n, err := held(f, ben); err != nil || n != bens {
		t.Errorf("control.db holds %d rows of the other member (%v); want the %d they had", n, err, bens)
	}
	if _, err := devices(ctx, s, other); err != nil {
		t.Errorf("the other member's session = %v; want it live", err)
	}
	if n, err := count(f, "deferred", "kind = 'doorbell'"); err != nil || n != 1 {
		t.Errorf("the deletion scheduled %d doorbells (%v); want the other member's device's alone", n, err)
	}
	if v, err := version(ctx, f, ben); err != nil || v <= seen {
		t.Errorf("the other member's state version = %d (%v); want past %d, so they learn the member left", v, err, seen)
	}
}

// A deletion is refused, and changes nothing, unless its fresh token names the caller, or while the caller owns a
// Space (C126).
func TestADeletionIsRefusedUnlessTheTokenNamesTheCallerAndTheyOwnNoSpace(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name    string
		subject string
		role    apiv1.Role
		code    connect.Code
		why     error
	}{
		{name: "another person's token", subject: "ben", code: connect.CodePermissionDenied},
		{name: "a Space's owner", subject: "ana", role: apiv1.Role_ROLE_OWNER, code: connect.CodeFailedPrecondition,
			why: authz.ErrOwner},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			log := logtest.New(t)
			f := control.Open(t)
			ctx := t.Context()
			s := serve(f, log)
			phone, err := signIn(ctx, s, "ana", 1)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := signIn(ctx, s, "ben", 2); err != nil {
				t.Fatal(err)
			}
			ana, err := userOf(ctx, s, phone)
			if err != nil {
				t.Fatal(err)
			}
			if c.role != apiv1.Role_ROLE_UNSPECIFIED {
				if err := join(ctx, f, "space", ana, c.role); err != nil {
					t.Fatal(err)
				}
			}
			before, err := dump(f)
			if err != nil {
				t.Fatal(err)
			}
			err = deleteAccount(ctx, s, phone, c.subject, 3)
			if connect.CodeOf(err) != c.code || c.why != nil && !errors.Is(err, c.why) {
				t.Fatalf("DeleteAccount = %v; want %v", err, c.code)
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the refusal quotes the token (%s): %v", form, err)
			}
			if after, err := dump(f); err != nil || after != before {
				t.Errorf("the refused deletion changed control.db (%v):\n%s\nwant:\n%s", err, after, before)
			}
			if ok, err := logged(ctx, f, ana); err != nil || ok {
				t.Errorf("the deletion log names the account: %t (%v); want not", ok, err)
			}
		})
	}
}

// A deletion answers only once the bucket holds it. A bucket that has not caught up answers the wait's refusal while
// the deletion stands, from its commit: the sessions are refused as the call waits and after it.
func TestADeletionAnswersOnceTheBucketHoldsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		ctx := t.Context()
		var landing replicatest.Landing
		s := serveLanding(f, log, landing.Landed, push.Gateways{})
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		ana, err := userOf(ctx, s, phone)
		if err != nil {
			t.Fatal(err)
		}
		landing.During(func() {
			if ok, err := logged(ctx, f, ana); err != nil || !ok {
				t.Errorf("while the call waits for the bucket, the log names the account: %t (%v); want committed", ok,
					err)
			}
			if _, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, phone); !errors.Is(
				err, session.ErrSignIn) {
				t.Errorf("while the call waits for the bucket, its session = %v; want refused from the commit on", err)
			}
		})
		landing.Answer(connect.NewError(connect.CodeUnavailable, errors.New("not landed")))
		if err := deleteAccount(ctx, s, phone, "ana", 2); connect.CodeOf(err) != connect.CodeUnavailable ||
			landing.Calls() != 1 {
			t.Fatalf("DeleteAccount while the bucket lags = %v after %d waits; want the wait's Unavailable after one", err,
				landing.Calls())
		}
		if n, err := held(f, ana); err != nil || n != 0 {
			t.Errorf("after the wait's refusal control.db holds %d rows of the account (%v); want the deletion to stand",
				n, err)
		}
	})
}

// The person behind a deleted account who signs in again with the same provider account is a new user, whose id the
// deletion log does not name, so no boot erases their new tenant file.
func TestSigningInAgainAfterADeletionMakesANewUser(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	f := control.Open(t)
	ctx := t.Context()
	s := serve(f, log)
	phone, err := signIn(ctx, s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	old, err := userOf(ctx, s, phone)
	if err != nil {
		t.Fatal(err)
	}
	if err := deleteAccount(ctx, s, phone, "ana", 2); err != nil {
		t.Fatal(err)
	}
	again, err := signIn(ctx, s, "ana", 3)
	if err != nil {
		t.Fatalf("signing in again after the deletion = %v", err)
	}
	user, err := userOf(ctx, s, again)
	if err != nil {
		t.Fatal(err)
	}
	if user == old {
		t.Errorf("signing in again reuses the deleted id %s; want a new one", old)
	}
	if ok, err := logged(ctx, f, user); err != nil || ok {
		t.Errorf("the deletion log names the new user: %t (%v); want not", ok, err)
	}
}

// A device signed out while its deletion ran answers as the gate does, and deletes nothing.
func TestADeletionFromADeviceSignedOutMeanwhileIsRefusedAsSignedOut(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	f := control.Open(t)
	ctx := t.Context()
	s := serve(f, log)
	phone, err := signIn(ctx, s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	laptop, err := signIn(ctx, s, "ana", 2)
	if err != nil {
		t.Fatal(err)
	}
	phoneCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.AuthServiceDeleteAccountProcedure, phone)
	if err != nil {
		t.Fatal(err)
	}
	out, err := apitest.Admitted(ctx, s.Control(), apiv1connect.AuthServiceSignOutProcedure, phone)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil {
		t.Fatal(err)
	}
	req, err := deleteAs("ana", nonce(3))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.DeleteAccount(phoneCtx, req); !errors.Is(err, session.ErrSignIn) {
		t.Fatalf("DeleteAccount from a device signed out meanwhile = %v; want refused as signed out", err)
	}
	if _, err := devices(ctx, s, laptop); err != nil {
		t.Errorf("the account's other session = %v; want it live, since nothing was deleted", err)
	}
}
