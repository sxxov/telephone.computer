package sync

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
)

// google is the provider the tests' sessions are signed in with.
const google = corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE

// sessionEnds are the ways the device's session ends, given the token the next session takes ("" for none): signing
// out, which deletes the token, and signing in again, which writes another.
var sessionEnds = map[string]struct {
	token string
	end   func(context.Context, *Sync) error
}{
	"signed out": {end: func(ctx context.Context, s *Sync) error { return s.CloseSession(ctx) }},
	"signed in again": {token: "t-2", end: func(ctx context.Context, s *Sync) error {
		return s.StartSession(ctx, "t-2", google)
	}},
}

// readHeld returns what core.sqlite holds of the user's: the chats with a window waiting, those planned, and whether it
// holds the server's state.
func readHeld(ctx context.Context, s *store.Store) (waiting []string, planned []string, state bool, err error) {
	err = s.Read(ctx, func(q *coredb.Queries) error {
		for _, key := range []string{backend.ChatKey, other} {
			next, err := q.FindNextUpload(ctx, `["`+key+`"]`)
			if err != nil {
				return err
			}
			if next != 0 {
				waiting = append(waiting, key)
			}
		}
		chats, err := q.ListPlannedChats(ctx, both)
		if err != nil {
			return err
		}
		for _, chat := range chats {
			if chat.LiveFrom.Valid {
				planned = append(planned, chat.Key)
			}
		}
		rows, err := q.ReadServerState(ctx)
		state = len(rows) > 0
		return err
	})
	return waiting, planned, state, err
}

// The session token changes only once core.sqlite holds nothing of the user's whose session ends: no window waiting,
// no chat planned and no server state, so a later session uploads none of the last one's queue. The keychain checks
// core.sqlite as it takes the change. Each case reads a state that funds both chats and plans both first.
func TestTheTokenChangesOnlyOnceTheQueueIsGone(t *testing.T) {
	t.Parallel()
	for name, tc := range sessionEnds {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey, other}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					_, err := insertLine(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
					return err
				}); err != nil {
					t.Fatal(err)
				}
				paid := backend.MakePaidState(7, backend.ChatKey, other)
				tag, err1 := backend.DeriveETag(paid)
				first, err2 := backend.AnswerState("", paid, time.Minute)
				if err := errors.Join(err1, err2); err != nil {
					t.Fatal(err)
				}
				var kept []string
				host := app.Host{Token: "t", Keep: func(token string) error {
					kept = append(kept, token)
					waiting, planned, state, err := readHeld(t.Context(), s)
					if err != nil || waiting != nil || planned != nil || state {
						t.Errorf("as the keychain takes the token, core.sqlite holds windows of %q, plans of %q, the "+
							"state: %t (%v); want none", waiting, planned, state, err)
					}
					return nil
				}}
				windows := newSync(s, stub.New(t, first).Transport, host)
				if _, err := windows.RefreshState(t.Context()); err != nil {
					t.Fatal(err)
				}
				if err := windows.planChats(t.Context(), both, tag); err != nil {
					t.Fatal(err)
				}
				if waiting, planned, state, err := readHeld(t.Context(), s); err != nil || len(waiting) != 2 ||
					len(planned) != 2 || !state {
					t.Fatalf("before the session ends, core.sqlite holds windows of %q, plans of %q, the state: %t (%v); "+
						"want both chats' and the state", waiting, planned, state, err)
				}
				if err := tc.end(t.Context(), windows); err != nil {
					t.Fatal(err)
				}
				if !slices.Equal(kept, []string{tc.token}) {
					t.Errorf("the keychain took %q; want %q", kept, tc.token)
				}
			})
		})
	}
}

// A pass on the chats a state assigned before the session ended plans and uploads nothing: the state was the last
// user's. The strict stub takes the one read of the state, and no upload.
func TestAPassOnTheLastSessionsStateUploadsNothing(t *testing.T) {
	t.Parallel()
	for name, tc := range sessionEnds {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				first, err := backend.AnswerState("", backend.MakePaidState(7, backend.ChatKey), time.Hour)
				if err != nil {
					t.Fatal(err)
				}
				windows := newSync(s, stub.New(t, first).Transport, app.Host{Token: "t"})
				last, err := windows.RefreshState(t.Context())
				if err != nil {
					t.Fatal(err)
				}
				if err := tc.end(t.Context(), windows); err != nil {
					t.Fatal(err)
				}
				_, _ = windows.Pass(t.Context(), last, false) // the strict stub fails the test on an upload
				if waiting, planned, _, err := readHeld(t.Context(), s); err != nil || waiting != nil || planned != nil {
					t.Errorf("after a pass on the last session's state, core.sqlite holds windows of %q, plans of %q (%v); "+
						"want none", waiting, planned, err)
				}
			})
		})
	}
}

// When the session ends, the server's state the device held leaves core.sqlite's bytes and its WAL's, with the file
// open throughout, as the core keeps it: a Space's name is the user's own words. The device's session ends by its
// sign-out, by a sign-in again, by a keychain that no longer holds the token, which the next read of the state finds,
// or by a read of the state that finds another user's, as a token changed outside StartSession would. The name is
// longer than a page, so it spills onto overflow pages. The WAL holds it first, so the scan is seen to find it.
func TestTheHeldStateLeavesTheFileAndItsWALAsTheSessionEnds(t *testing.T) {
	t.Parallel()
	named := backend.MakePaidState(7)
	named.Spaces = []*apiv1.Space{{Id: "s", Name: strings.Repeat(sink.Sentinel+" ", 200)}}
	ends := map[string]func(context.Context, *store.Store) error{
		"another user's state read": func(ctx context.Context, s *store.Store) error {
			theirs := backend.MakePaidState(8)
			theirs.UserId = "u-2"
			tag, err1 := backend.DeriveETag(named)
			next, err2 := backend.AnswerState(tag, theirs, time.Minute)
			if err := errors.Join(err1, err2); err != nil {
				return err
			}
			_, err := newSync(s, stub.New(t, next).Transport, app.Host{Token: "t"}).RefreshState(ctx)
			return err
		},
		// RefreshState joins the forget's own error, if any, to ErrSignedOut.
		"the keychain lost the token": func(ctx context.Context, s *store.Store) error {
			_, err := newSync(s, stub.New(t).Transport, app.Host{}).RefreshState(ctx)
			if joined, ok := err.(interface{ Unwrap() []error }); !ok || !slices.Equal(joined.Unwrap(), []error{ErrSignedOut}) {
				return fmt.Errorf("the read of the state ended with %w; want ErrSignedOut alone", err)
			}
			return nil
		},
	}
	for name, tc := range sessionEnds {
		ends[name] = func(ctx context.Context, s *store.Store) error {
			return tc.end(ctx, newSync(s, stub.New(t).Transport, app.Host{Token: "t"}))
		}
	}
	for name, end := range ends {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				path := filepath.Join(t.TempDir(), "core.sqlite")
				s, err := store.Open(t.Context(), path)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
				first, err := backend.AnswerState("", named, time.Minute)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := newSync(s, stub.New(t, first).Transport, app.Host{Token: "t"}).RefreshState(t.Context()); err != nil {
					t.Fatal(err)
				}
				if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
					t.Fatalf("the WAL holds none of the state to begin with (%v)", err)
				}
				if err := end(t.Context(), s); err != nil {
					t.Fatal(err)
				}
				for _, p := range []string{path, path + "-wal"} {
					if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
						t.Errorf("once the session ends, %s holds the state (%s), %v", filepath.Base(p), form, err)
					}
				}
			})
		})
	}
}

// A session's end forgets for which push token each account's endpoint was given, and keeps its reference: our server
// deleted the endpoints with the device's session, so the next session's registration asks each account a new one
// under the same reference.
func TestASessionsEndForgetsEachAccountsPushTokenAndKeepsItsReference(t *testing.T) {
	t.Parallel()
	for name, tc := range sessionEnds {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := coreSQLite.Open(t)
			var account int64
			err := s.Write(t.Context(), func(q *coredb.Queries) (err error) {
				account, err = q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "a"})
				return err
			})
			reference := strings.Repeat("r", 43)
			_, kerr := s.KeepPushReference(t.Context(), account, reference)
			derr := s.Write(t.Context(), func(q *coredb.Queries) error {
				return q.SetAccountPushTokenDigest(t.Context(),
					coredb.SetAccountPushTokenDigestParams{PushTokenDigest: "digest", ID: account})
			})
			if err := errors.Join(err, kerr, derr); err != nil {
				t.Fatal(err)
			}
			if err := tc.end(t.Context(), newSync(s, stub.New(t).Transport, app.Host{Token: "t"})); err != nil {
				t.Fatal(err)
			}
			got, err := s.ListPushAccounts(t.Context())
			if want := []store.PushAccount{{ID: account, Reference: reference}}; err != nil || !slices.Equal(got, want) {
				t.Errorf("after the session's end the accounts are %+v, %v; want %+v", got, err, want)
			}
		})
	}
}

// A session ends even while a reader holds the WAL past the busy timeout: the forget commits, so the token changes,
// and the session's end returns ErrNotScrubbed after, as the WAL may still hold the forgotten state until the next
// Erase truncates it. Keeping the token would undo a sign-out: the next read of the state would plan for the user who
// asked to leave. The read is held in real time, as SQLite's busy timeout waits outside Go's clock.
func TestASessionEndsThoughAReaderHoldsTheWAL(t *testing.T) {
	t.Parallel()
	for name, tc := range sessionEnds {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := coreSQLite.Open(t)
			first, err := backend.AnswerState("", backend.MakePaidState(7, backend.ChatKey), time.Minute)
			if err != nil {
				t.Fatal(err)
			}
			var kept []string
			host := app.Host{Token: "t", Keep: func(token string) error { kept = append(kept, token); return nil }}
			windows := newSync(s, stub.New(t, first).Transport, host)
			if _, err := windows.RefreshState(t.Context()); err != nil {
				t.Fatal(err)
			}
			reading, release, read := make(chan struct{}), make(chan struct{}), make(chan error, 1)
			go func() {
				read <- s.Read(t.Context(), func(q *coredb.Queries) error {
					_, err := q.ReadServerState(t.Context())
					close(reading)
					<-release
					return err
				})
			}()
			<-reading
			err = tc.end(t.Context(), windows)
			close(release)
			if rerr := <-read; rerr != nil {
				t.Fatal(rerr)
			}
			if !errors.Is(err, store.ErrNotScrubbed) || !slices.Equal(kept, []string{tc.token}) {
				t.Errorf("the session's end = %v, the keychain taking %q; want ErrNotScrubbed, taking %q", err, kept,
					tc.token)
			}
			if _, _, state, err := readHeld(t.Context(), s); err != nil || state {
				t.Errorf("core.sqlite holds the state: %t (%v); want none", state, err)
			}
		})
	}
}

// A call that reads the keychain while a sign-in changes the session carries the last session's token, though the
// session has moved on: our server's refusal of it as signed out ends nothing, and the new token stays. The call is
// made as the keychain is handed the new token, before it holds it.
func TestARefusalOfATokenReadMidChangeLeavesTheNewOne(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		refusal, err1 := backend.RefuseSignedOut()
		refused, err2 := backend.RefuseState(refusal)
		if err := errors.Join(err1, err2); err != nil {
			t.Fatal(err)
		}
		stubbed := stub.New(t, refused)
		keychain := app.NewKeychain("t")
		var windows *Sync
		var midChange error
		host := app.Host{Keychain: keychain, Keep: func(token string) error {
			if token == "t-2" {
				_, _, _, midChange = windows.client.FetchState(t.Context(), "")
			}
			return nil
		}}
		windows = newSync(coreSQLite.Open(t), stubbed.Transport, host)
		if err := windows.StartSession(t.Context(), "t-2", google); err != nil {
			t.Fatal(err)
		}
		if !errors.Is(midChange, errSessionRefused) {
			t.Fatalf("the read mid-change = %v; want it refused as signed out", midChange)
		}
		if err := windows.endRefusedSession(t.Context()); err != nil {
			t.Fatal(err)
		}
		if token := keychain.ReadToken(); token != "t-2" {
			t.Errorf("after the refusal the keychain holds another token than the new session's, or none")
		}
		if got, want := listBearers(stubbed), []string{"Bearer t"}; !slices.Equal(got, want) {
			t.Errorf("the server was sent %q; want %q", got, want)
		}
	})
}

// A session's provider stands beside its token in the keychain: written before the token and deleted after it, so no
// token is ever held without one, and the session read back names it. Each start and end closes the channel a reader
// took before it, and only that one.
func TestTheProviderStandsBesideTheToken(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		keychain := app.NewKeychain("")
		var beside []string // the provider the keychain held as each token change reached it
		host := app.Host{Keychain: keychain, Keep: func(string) error {
			beside = append(beside, keychain.ReadProvider())
			return nil
		}}
		windows := newSync(coreSQLite.Open(t), stub.New(t).Transport, host)
		before := windows.WatchSession()
		if err := windows.StartSession(t.Context(), "t-2", google); err != nil {
			t.Fatal(err)
		}
		signedIn, err := windows.ReadSessionState(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if got := signedIn.GetSignedIn().GetProvider(); got != google {
			t.Errorf("signed in, the session reads %v; want signed in with %v", signedIn, google)
		}
		between := windows.WatchSession()
		if !isClosed(before) || isClosed(between) {
			t.Errorf("after a start the earlier watch is closed: %t, the later: %t; want only the earlier",
				isClosed(before), isClosed(between))
		}
		if err := windows.CloseSession(t.Context()); err != nil {
			t.Fatal(err)
		}
		signedOut, err := windows.ReadSessionState(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if signedOut.GetSignedOut() == nil || keychain.ReadProvider() != "" || !isClosed(between) {
			t.Errorf("signed out, the session reads %v, the provider is kept: %t, the watch closed: %t; want signed "+
				"out, none kept, closed", signedOut, keychain.ReadProvider() != "", isClosed(between))
		}
		if want := []string{google.String(), google.String()}; !slices.Equal(beside, want) {
			t.Errorf("as the token was written, then deleted, the keychain held the providers %q; want %q", beside,
				want)
		}
	})
}

func isClosed(watch <-chan struct{}) bool {
	select {
	case <-watch:
		return true
	default:
		return false
	}
}
