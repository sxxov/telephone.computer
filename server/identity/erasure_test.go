package identity

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"

	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/scheduler"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// chatKeys are the chats ana registered before her deletion.
var chatKeys = []string{"whatsapp:1", "whatsapp:2"}

// erasureCase is how ana's erasure meets the world: a window's upload holds her tenant file open across the deletion,
// letting go holdFor later; her file's first erase ends with its context; or her deletion was logged before
// deletions queued their erasure, so only the boot's re-queue queues it.
type erasureCase struct {
	held, endsOnce, logged bool
}

// holdFor is how long a held tenant file stays held: chats' processTimeout, the longest a window's upload runs.
const holdFor = 5 * time.Minute

// convertBool returns 1 for true and 0 for false.
func convertBool(b bool) int {
	if b {
		return 1
	}
	return 0
}

var erasureCases = map[string]erasureCase{
	"nothing in the way":                     {},
	"an upload holds the tenant file":        {held: true},
	"the first erase ends with its context":  {endsOnce: true},
	"logged before erasure was queued":       {logged: true},
	"held, ending once, and logged long ago": {held: true, endsOnce: true, logged: true},
}

// readErasure returns ana's erasure as control.db holds it: its row's payload, whether the row is there, and its
// finished mark.
func readErasure(t *testing.T, f *database.File, user string) (*serverv1.Erasure, bool, int64) {
	var payload []byte
	var finished int64
	err := f.Read(t.Context(), func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(t.Context(), `SELECT finished_at FROM deletion_log WHERE user_id = ?`,
			user).Scan(&finished); err != nil {
			return err
		}
		return tx.QueryRowContext(t.Context(), `SELECT payload FROM deferred WHERE kind = ? AND key = ?`,
			serverv1.DeferredKind_DEFERRED_KIND_ERASURE, user).Scan(&payload)
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, finished
	}
	if err != nil {
		t.Fatal(err)
	}
	var e serverv1.Erasure
	if err := proto.Unmarshal(payload, &e); err != nil {
		t.Fatal(err)
	}
	return &e, true, finished
}

// deleteAnasAccount deletes ana's account: through DeleteAccount, or, when logged, as a deletion before erasure was
// queued did, logging it and deleting her users row alone.
func deleteAnasAccount(t *testing.T, s *Service, phone, ana string, logged bool) {
	if !logged {
		if err := deleteAccount(t.Context(), s, phone, "ana", 2); err != nil {
			t.Fatal(err)
		}
		return
	}
	if err := s.control.Write(t.Context(), func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.LogDeletion(t.Context(), controldb.LogDeletionParams{UserID: ana, DeletedAt: 1}); err != nil {
			return err
		}
		return q.DeleteUser(t.Context(), ana)
	}); err != nil {
		t.Fatal(err)
	}
}

// buildEraser is the erasure's handler over f, tenants and copies' Erase, its first erase ending with its context when
// endsOnce, in a ticker that runs it.
func buildEraser(t *testing.T, f *database.File, tenants *store.Tenants, copies *replica.Replica, endsOnce bool,
	logger *slog.Logger,
) *deferred.Ticker {
	erase := copies.Erase
	if endsOnce {
		erase = func(ctx context.Context, user string) error {
			erase = copies.Erase
			return context.DeadlineExceeded
		}
	}
	return scheduler.MakeTicker(t, f, map[serverv1.DeferredKind]deferred.Handler{
		serverv1.DeferredKind_DEFERRED_KIND_ERASURE: NewErasure(f, tenants,
			func(ctx context.Context, user string) error { return erase(ctx, user) }).Run,
	}, logger)
}

// A deleted account's erasure runs as deferred work and finishes: it closes the tenant file to its holders, erases it
// though the account has gone, and marks the deletion finished, its row going with it. An erase that fails, its
// context's end included, is not done: the row stays, unfinished, until a retry erases. The boot's re-queue queues a
// deletion logged before erasure was.
func TestADeletedAccountsErasureFinishesThroughEveryFailure(t *testing.T) {
	t.Parallel()
	for name, c := range erasureCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				f := controlFile.Open(t)
				s := buildService(f, log)
				dir := t.TempDir()
				if err := os.Mkdir(filepath.Join(dir, store.TenantFiles), 0o700); err != nil {
					t.Fatal(err)
				}
				tenants := store.NewTenants(dir)
				copies := replica.New(config.Replica{Dir: t.TempDir()}, dir, logging.New(log))
				phone, ana := signUp(t, s, f)
				_, release, err := tenants.Open(t.Context(), ana)
				if err != nil {
					t.Fatal(err)
				}
				if c.held {
					go func() {
						time.Sleep(holdFor)
						_ = release()
					}()
				} else if err := release(); err != nil {
					t.Fatal(err)
				}
				deleteAnasAccount(t, s, phone, ana, c.logged)
				if err := RequeueErasure(t.Context(), f, []string{ana}, time.Now()); err != nil {
					t.Fatal(err)
				}
				if e, queued, _ := readErasure(t, f, ana); !queued || e.GetUserId() != ana {
					t.Fatalf("queued %v for %q, want ana's erasure", queued, e.GetUserId())
				}
				ticker := buildEraser(t, f, tenants, copies, c.endsOnce, logging.New(log))
				start := time.Now()
				if err := ticker.Tick(t.Context()); err != nil {
					t.Fatal(err)
				}
				if c.held && time.Since(start) >= holdFor {
					t.Fatalf("the tick waited %s for the holder; want it to back off first", time.Since(start))
				}
				path := store.FormatTenantFilePath(dir, ana)
				// A held file, then an erase that ends, each fails one attempt, which waits out its backoff: holdFor is
				// longer than either's.
				for range convertBool(c.held) + convertBool(c.endsOnce) {
					if _, queued, finished := readErasure(t, f, ana); !queued || finished != 0 {
						t.Fatalf("after a failed attempt: queued %v, finished at %d", queued, finished)
					}
					time.Sleep(holdFor)
					if err := ticker.Tick(t.Context()); err != nil {
						t.Fatal(err)
					}
				}
				if _, queued, finished := readErasure(t, f, ana); queued || finished == 0 {
					t.Fatalf("queued %v, finished at %d: want finished and gone", queued, finished)
				}
				if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
					t.Fatalf("the tenant file stayed: %v", err)
				}
				if _, _, err := tenants.Open(t.Context(), ana); !errors.Is(err, store.ErrClosed) {
					t.Fatalf("Open after erasure: %v, want ErrClosed", err)
				}
			})
		})
	}
}

// signUp signs ana in on her phone through s, registers chatKeys for her in f, and returns the phone's session and her
// id.
func signUp(t *testing.T, s *Service, f *database.File) (string, string) {
	phone, err := signIn(t.Context(), s, "ana", 1)
	if err != nil {
		t.Fatal(err)
	}
	user, err := findUser(t.Context(), s, phone)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		for _, key := range chatKeys {
			if err := controldb.New(tx).RegisterChat(t.Context(), controldb.RegisterChatParams{
				OwnerID: user, ChatKey: key, CanonicalID: key, RegisteredAt: 1,
			}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return phone, user
}

// A deletion queues an erasure that names the account alone, and an erasure queued with its chats, as deletions queued
// them before the chats left the payload, still decodes and runs to its finish.
func TestAnErasureQueuedWithItsChatsStillRuns(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		s := buildService(f, log)
		dir := t.TempDir()
		if err := os.Mkdir(filepath.Join(dir, store.TenantFiles), 0o700); err != nil {
			t.Fatal(err)
		}
		phone, ana := signUp(t, s, f)
		deleteAnasAccount(t, s, phone, ana, false)
		alone, err := proto.MarshalOptions{Deterministic: true}.Marshal(&serverv1.Erasure{UserId: ana})
		if err != nil {
			t.Fatal(err)
		}
		var queued []byte
		if err := f.Read(t.Context(), func(tx *sql.Tx) error {
			return tx.QueryRowContext(t.Context(), `SELECT payload FROM deferred WHERE kind = ? AND key = ?`,
				serverv1.DeferredKind_DEFERRED_KIND_ERASURE, ana).Scan(&queued)
		}); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(queued, alone) {
			t.Errorf("the deletion queued a payload of %d bytes; want the account's id alone, %d", len(queued), len(alone))
		}
		withChats := alone
		for _, key := range chatKeys {
			withChats = protowire.AppendTag(withChats, 2, protowire.BytesType)
			withChats = protowire.AppendString(withChats, key)
		}
		if err := f.Write(t.Context(), func(tx *sql.Tx) error {
			_, err := tx.ExecContext(t.Context(), `UPDATE deferred SET payload = ? WHERE kind = ? AND key = ?`,
				withChats, serverv1.DeferredKind_DEFERRED_KIND_ERASURE, ana)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		copies := replica.New(config.Replica{Dir: t.TempDir()}, dir, logging.New(log))
		ticker := buildEraser(t, f, store.NewTenants(dir), copies, false, logging.New(log))
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
		if _, queued, finished := readErasure(t, f, ana); queued || finished == 0 {
			t.Errorf("the erasure queued with chats: queued %v, finished at %d; want finished and gone", queued, finished)
		}
	})
}

// An invalidation of a deleted account's chat that runs after its deletion, as a window run admitted before it and
// finishing after it does, writes the chat's epoch back; the erasure's last write deletes it again, so the account's
// ids do not stay in control.db.
func TestAnErasureDeletesTheEpochsARunWroteAfterTheDeletion(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		s := buildService(f, log)
		dir := t.TempDir()
		if err := os.Mkdir(filepath.Join(dir, store.TenantFiles), 0o700); err != nil {
			t.Fatal(err)
		}
		phone, ana := signUp(t, s, f)
		deleteAnasAccount(t, s, phone, ana, false)
		var begun suggest.InvalidationInFlight
		if err := f.Write(t.Context(), func(tx *sql.Tx) (err error) {
			begun, err = suggest.BeginInvalidation(t.Context(), tx,
				suggest.Invalidation{Chat: suggest.Chat{Owner: ana, Key: chatKeys[0]}, Memories: true})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := suggest.FinishInvalidation(t.Context(), f, begun, suggest.Superseded); err != nil {
			t.Fatal(err)
		}
		if n := countEpochs(t, f, ana); n != 1 {
			t.Fatalf("the run after the deletion left %d epochs of the account; want the one it wrote back", n)
		}
		copies := replica.New(config.Replica{Dir: t.TempDir()}, dir, logging.New(log))
		ticker := buildEraser(t, f, store.NewTenants(dir), copies, false, logging.New(log))
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
		if _, queued, finished := readErasure(t, f, ana); queued || finished == 0 {
			t.Fatalf("the erasure: queued %v, finished at %d; want finished and gone", queued, finished)
		}
		if n := countEpochs(t, f, ana); n != 0 {
			t.Errorf("the finished erasure left %d epochs of the account; want none", n)
		}
	})
}

// countEpochs counts the chat epochs of user's chats in f.
func countEpochs(t *testing.T, f *database.File, user string) int {
	var n int
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM chat_epochs WHERE owner_id = ?", user).Scan(&n)
	}); err != nil {
		t.Fatal(err)
	}
	return n
}
