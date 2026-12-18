package identity

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/identity/dev"
	"telephone.computer/shared/refusal"
	"telephone.computer/shared/sensitive"
)

// makeDeleteRequest makes the request of a device deleting its account with a fresh dev token for subject, made with
// nonce.
func makeDeleteRequest(subject, nonce string) (apiv1server.DeleteAccountRequest, error) {
	token, err := dev.Sign(devKey, subject+sink.Sentinel, "", nonce, time.Now())
	return apiv1server.DeleteAccountRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: sensitive.NewSecret(token), Nonce: sensitive.NewSecret(nonce),
	}, err
}

// deleteAccount deletes the account of the session held, re-confirming with a fresh token for subject.
func deleteAccount(ctx context.Context, s *Service, held, subject string, n int) error {
	ctx, err := endpoint.Admit(ctx, s.control, apiv1connect.AuthServiceDeleteAccountProcedure, held)
	if err != nil {
		return err
	}
	req, err := makeDeleteRequest(subject, formatNonce(n))
	if err != nil {
		return err
	}
	_, err = s.DeleteAccount(ctx, req)
	return err
}

func findUser(ctx context.Context, s *Service, held string) (string, error) {
	ctx, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceListProcedure, held)
	if err != nil {
		return "", err
	}
	return session.ReadCaller(ctx).User, nil
}

// registerPush gives each of user's devices a push registration: rows a deletion's cascade must take.
func registerPush(ctx context.Context, f *database.File, user string) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO push_registrations (device_id, gateway, token)
			SELECT id, 'fcm', 'token-' || id FROM devices WHERE user_id = ?`, user)
		return err
	})
}

// countHeld counts what control.db holds of user beyond the deletion log: their users row, devices, push registrations
// and memberships.
func countHeld(f *database.File, user string) (int, error) {
	n := 0
	for _, c := range []struct{ table, where string }{
		{"users", "id = ?"},
		{"devices", "user_id = ?"},
		{"push_registrations", "device_id IN (SELECT id FROM devices WHERE user_id = ?)"},
		{"space_members", "user_id = ?"},
	} {
		m, err := countRows(f, c.table, c.where, user)
		if err != nil {
			return 0, err
		}
		n += m
	}
	return n, nil
}

// isLogged reports whether the deletion log names user.
func isLogged(ctx context.Context, f *database.File, user string) (bool, error) {
	var users []string
	err := f.Read(ctx, func(tx *sql.Tx) (err error) {
		users, err = controldb.New(tx).ListDeletedUsers(ctx)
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
// whose session ends at the commit, with its push registration. Another person's rows and session stay.
func TestDeletingAnAccountSignsEveryDeviceOutAndLogsIt(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	f := controlFile.Open(t)
	ctx := t.Context()
	s := buildService(f, log)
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
	ana, err := findUser(ctx, s, phone)
	if err != nil {
		t.Fatal(err)
	}
	ben, err := findUser(ctx, s, other)
	if err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{ana, ben} {
		if err := registerPush(ctx, f, user); err != nil {
			t.Fatal(err)
		}
	}
	bens, err := countHeld(f, ben)
	if err != nil {
		t.Fatal(err)
	}
	if err := deleteAccount(ctx, s, phone, "ana", 4); err != nil {
		t.Fatalf("DeleteAccount = %v", err)
	}
	for _, gone := range []string{phone, laptop} {
		if _, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceListProcedure, gone); !errors.Is(err,
			refusal.ErrSignIn) {
			t.Errorf("a deleted account's session = %v; want refused", err)
		}
	}
	if n, err := countHeld(f, ana); err != nil || n != 0 {
		t.Errorf("control.db holds %d rows of the deleted account (%v); want none", n, err)
	}
	if ok, err := isLogged(ctx, f, ana); err != nil || !ok {
		t.Errorf("the deletion log names the deleted account: %t (%v); want it to", ok, err)
	}
	if n, err := countHeld(f, ben); err != nil || n != bens {
		t.Errorf("control.db holds %d rows of the other person (%v); want the %d they had", n, err, bens)
	}
	if _, err := listDevices(ctx, s, other); err != nil {
		t.Errorf("the other person's session = %v; want it live", err)
	}
}

// A deletion is refused, and changes nothing, unless its fresh token names the caller.
func TestADeletionIsRefusedUnlessItsTokenNamesTheCaller(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	f := controlFile.Open(t)
	ctx := t.Context()
	s := buildService(f, log)
	phone, err := signIn(ctx, s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := signIn(ctx, s, "ben", 2); err != nil {
		t.Fatal(err)
	}
	ana, err := findUser(ctx, s, phone)
	if err != nil {
		t.Fatal(err)
	}
	before, err := dump(f)
	if err != nil {
		t.Fatal(err)
	}
	err = deleteAccount(ctx, s, phone, "ben", 3)
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeleteAccount with another person's token = %v; want PermissionDenied", err)
	}
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the token (%s): %v", form, err)
	}
	if after, err := dump(f); err != nil || after != before {
		t.Errorf("the refused deletion changed control.db (%v):\n%s\nwant:\n%s", err, after, before)
	}
	if ok, err := isLogged(ctx, f, ana); err != nil || ok {
		t.Errorf("the deletion log names the account: %t (%v); want not", ok, err)
	}
}

// A deletion answers only once the bucket holds it. A bucket that has not caught up answers the wait's refusal while
// the deletion stands, from its commit: the sessions are refused as the call waits and after it.
func TestADeletionAnswersOnceTheBucketHoldsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		ctx := t.Context()
		var landing bucket.Landing
		s := buildServiceWaitingOn(f, log, landing.Wait, push.Gateways{})
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		ana, err := findUser(ctx, s, phone)
		if err != nil {
			t.Fatal(err)
		}
		landing.RunDuring(func() {
			if ok, err := isLogged(ctx, f, ana); err != nil || !ok {
				t.Errorf("while the call waits for the bucket, the log names the account: %t (%v); want committed", ok,
					err)
			}
			if _, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceListProcedure, phone); !errors.Is(
				err, refusal.ErrSignIn) {
				t.Errorf("while the call waits for the bucket, its session = %v; want refused from the commit on", err)
			}
		})
		landing.Answer(connect.NewError(connect.CodeUnavailable, errors.New("not landed")))
		if err := deleteAccount(ctx, s, phone, "ana", 2); connect.CodeOf(err) != connect.CodeUnavailable ||
			landing.CountCalls() != 1 {
			t.Fatalf("DeleteAccount while the bucket lags = %v after %d waits; want the wait's Unavailable after one", err,
				landing.CountCalls())
		}
		if n, err := countHeld(f, ana); err != nil || n != 0 {
			t.Errorf("after the wait's refusal control.db holds %d rows of the account (%v); want the deletion to stand",
				n, err)
		}
	})
}

// The person behind a deleted account who signs in again with the same provider account is a new user, whose id the
// deletion log does not name, so no boot erases their new tenant file.
func TestSigningInAgainAfterADeletionMakesANewUser(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	f := controlFile.Open(t)
	ctx := t.Context()
	s := buildService(f, log)
	phone, err := signIn(ctx, s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	old, err := findUser(ctx, s, phone)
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
	user, err := findUser(ctx, s, again)
	if err != nil {
		t.Fatal(err)
	}
	if user == old {
		t.Errorf("signing in again reuses the deleted id %s; want a new one", old)
	}
	if ok, err := isLogged(ctx, f, user); err != nil || ok {
		t.Errorf("the deletion log names the new user: %t (%v); want not", ok, err)
	}
}

// A device signed out while its deletion ran answers as the gate does, and deletes nothing.
func TestADeletionFromADeviceSignedOutMeanwhileIsRefusedAsSignedOut(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	f := controlFile.Open(t)
	ctx := t.Context()
	s := buildService(f, log)
	phone, err := signIn(ctx, s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	laptop, err := signIn(ctx, s, "ana", 2)
	if err != nil {
		t.Fatal(err)
	}
	phoneCtx, err := endpoint.Admit(ctx, s.control, apiv1connect.AuthServiceDeleteAccountProcedure, phone)
	if err != nil {
		t.Fatal(err)
	}
	out, err := endpoint.Admit(ctx, s.control, apiv1connect.AuthServiceSignOutProcedure, phone)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil {
		t.Fatal(err)
	}
	req, err := makeDeleteRequest("ana", formatNonce(3))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.DeleteAccount(phoneCtx, req); !errors.Is(err, refusal.ErrSignIn) {
		t.Fatalf("DeleteAccount from a device signed out meanwhile = %v; want refused as signed out", err)
	}
	if _, err := listDevices(ctx, s, laptop); err != nil {
		t.Errorf("the account's other session = %v; want it live, since nothing was deleted", err)
	}
}

// family is the Space of the cache test: ben owns it, and ana and cy are members. Each of the three assigned their
// chat there.
const family = "00000000-0000-4000-8000-0000000000f1"

// seedFamily adds family to control.db, paid for with no end, over the users of each of chats, and gives each chat an
// epoch, as an invalidation once moved it, so every row's chat has an epoch row.
func seedFamily(t *testing.T, f *database.File, chats []suggest.Chat) {
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		ctx, q := t.Context(), controldb.New(tx)
		if err := q.AddSpace(ctx, controldb.AddSpaceParams{ID: family, Name: "Family",
			Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		for i, c := range chats {
			role := apiv1.Role_ROLE_MEMBER
			if i == 1 {
				role = apiv1.Role_ROLE_OWNER
			}
			if err := handler.AddMember(ctx, tx, family, c.Owner, role, int64(i)); err != nil {
				return err
			}
			if err := handler.AssignChat(ctx, tx, family, c.Owner, c.Key, 1); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "INSERT INTO chat_epochs (owner_id, chat_key, epoch, pending) "+
				"VALUES (?, ?, 1, 0)", c.Owner, c.Key); err != nil {
				return err
			}
		}
		return q.GrantEntitlement(ctx, family)
	}); err != nil {
		t.Fatal(err)
	}
}

// putRow writes, as actor, family's one option for message, asked from asked, from the memory of each of shown, at
// the epochs seedFamily gave their chats.
func putRow(t *testing.T, f *database.File, actor, message string, asked suggest.Chat, shown ...suggest.Dependency) {
	e := suggest.Entry{Key: suggest.Key{Space: family, Target: suggest.Target{Canonical: "group", Message: message},
		Model: "m", Prompt: "p"}, TargetChat: asked, Generation: time.UnixMilli(1), Dependencies: shown,
		Epochs:  suggest.Epochs{Chats: map[suggest.Chat]int64{asked: 1}},
		Options: []suggest.Option{{Text: sensitive.NewText("Saturday works"), Memories: shown}}}
	for _, d := range shown {
		e.Epochs.Chats[d.Chat] = 1
	}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		wrote, err := suggest.Put(t.Context(), tx, actor, e, time.UnixMilli(2))
		if err == nil && !wrote {
			t.Errorf("the row for %s was not written", message)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

// readCache reads what control.db's suggestion cache holds: the targets of its rows, how many of its rows' chats,
// memories and cited memories, and chat epochs, name user, how many options it holds, and how many of its rows' chats
// have no epoch row.
func readCache(t *testing.T, f *database.File, user string) (targets []string, named, options, unmoved int) {
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(t.Context(), "SELECT message_id FROM suggestion_cache ORDER BY message_id")
		if err != nil {
			return err
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var m string
			if err := rows.Scan(&m); err != nil {
				return err
			}
			targets = append(targets, m)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for _, table := range []string{"suggestion_chats", "suggestion_dependencies", "suggestion_option_memories",
			"chat_epochs"} {
			var n int
			if err := tx.QueryRowContext(t.Context(), "SELECT count(*) FROM "+table+" WHERE owner_id = ?",
				user).Scan(&n); err != nil {
				return err
			}
			named += n
		}
		if err := tx.QueryRowContext(t.Context(), "SELECT count(*) FROM suggestion_options").Scan(&options); err != nil {
			return err
		}
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM suggestion_chats AS d LEFT JOIN chat_epochs AS e "+
			"ON e.owner_id = d.owner_id AND e.chat_key = d.chat_key WHERE e.owner_id IS NULL").Scan(&unmoved)
	}); err != nil {
		t.Fatal(err)
	}
	return targets, named, options, unmoved
}

// Deleting an account deletes, in its one transaction, every reply option written from its chats or its memories, and
// its chat epochs, paid for or lapsed: a lapsed Space keeps its options for ever (SP-8), so the deletion is their only
// end. Ana's own row goes, and so does ben's that showed her memory; ben's from cy's chat stays, with the epoch of each
// chat it depends on, and the members left are rung.
func TestDeletingAnAccountDeletesTheReplyOptionsOfItsChats(t *testing.T) {
	t.Parallel()
	for name, lapsed := range map[string]bool{"paid for": false, "lapsed": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := controlFile.Open(t)
			s := buildService(f, sink.New(t))
			var held, users []string
			for i, subject := range []string{"ana", "ben", "cy"} {
				phone, err := signIn(t.Context(), s, subject, i+1)
				if err != nil {
					t.Fatal(err)
				}
				user, err := findUser(t.Context(), s, phone)
				if err != nil {
					t.Fatal(err)
				}
				if err := registerPush(t.Context(), f, user); err != nil {
					t.Fatal(err)
				}
				held, users = append(held, phone), append(users, user)
			}
			anas := suggest.Chat{Owner: users[0], Key: "chat-ana"}
			bens := suggest.Chat{Owner: users[1], Key: "chat-ben"}
			cys := suggest.Chat{Owner: users[2], Key: "chat-cy"}
			seedFamily(t, f, []suggest.Chat{anas, bens, cys})
			putRow(t, f, users[0], "asked-by-ana", anas)
			putRow(t, f, users[1], "showed-anas", bens, suggest.Dependency{Chat: anas, Memory: "a-picnic"})
			putRow(t, f, users[1], "showed-cys", bens, suggest.Dependency{Chat: cys, Memory: "c-picnic"})
			if lapsed {
				if err := handler.PayUntil(t.Context(), f, family, time.Now().Add(-time.Hour)); err != nil {
					t.Fatal(err)
				}
			}
			if err := f.Write(t.Context(), func(tx *sql.Tx) error { return handler.DropRings(t.Context(), tx) }); err != nil {
				t.Fatal(err)
			}

			if err := deleteAccount(t.Context(), s, held[0], "ana", 4); err != nil {
				t.Fatal(err)
			}
			targets, named, options, unmoved := readCache(t, f, users[0])
			if !slices.Equal(targets, []string{"showed-cys"}) || options != 1 {
				t.Errorf("the cache keeps rows for %q with %d options; want cy's alone, with its one", targets, options)
			}
			if named != 0 {
				t.Errorf("the cache keeps %d chats, memories, cited memories and epochs of ana's; want none", named)
			}
			if unmoved != 0 {
				t.Errorf("%d chats of the rows left have no epoch row; want each chat's epoch kept", unmoved)
			}
			for _, user := range users[1:] {
				if n, err := handler.CountRings(t.Context(), f, user); err != nil || n != 1 {
					t.Errorf("the deletion left a member's device %d doorbells, %v; want one", n, err)
				}
			}
		})
	}
}

// A deletion whose WAL a reader holds past the busy timeout, so that it is not truncated, still waits for the bucket
// to hold it before it answers Unavailable: its retry is refused as signed out and never waits, so a lost host would
// otherwise restore the account. It logs NotScrubbed with the error's class alone, and the deletion stands.
func TestADeletionThatCannotTruncateTheWALStillWaitsForTheBucket(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		ctx := t.Context()
		var landing bucket.Landing
		s := buildServiceWaitingOn(f, log, landing.Wait, push.Gateways{})
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		ana, err := findUser(ctx, s, phone)
		if err != nil {
			t.Fatal(err)
		}
		reading, release := make(chan struct{}), make(chan struct{})
		var reader sync.WaitGroup
		reader.Go(func() {
			if err := f.Read(ctx, func(tx *sql.Tx) error {
				var n int
				err := tx.QueryRowContext(ctx, "SELECT count(*) FROM users").Scan(&n) // its snapshot
				close(reading)
				<-release
				return err
			}); err != nil {
				t.Error(err)
			}
		})
		<-reading
		if err := deleteAccount(ctx, s, phone, "ana", 2); connect.CodeOf(err) != connect.CodeUnavailable ||
			!errors.Is(err, store.ErrNotScrubbed) || landing.CountCalls() != 1 {
			t.Errorf("DeleteAccount with a reader on the WAL = %v after %d waits for the bucket; want Unavailable, %v, "+
				"after one", err, landing.CountCalls(), store.ErrNotScrubbed)
		}
		sink.Await(t, log, sink.FormatLine(slog.LevelError, store.NotScrubbed)+`,"err_class"`)
		close(release)
		reader.Wait()
		if n, err := countHeld(f, ana); err != nil || n != 0 {
			t.Errorf("control.db holds %d rows of the account (%v); want the deletion to stand", n, err)
		}
	})
}
