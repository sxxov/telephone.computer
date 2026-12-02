package identity

import (
	"context"
	"database/sql"
	"time"

	"google.golang.org/protobuf/proto"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
)

// queueErasure queues user's erasure in the deletion's transaction, before its cascade deletes their chats: the
// erasure keeps them, since the boot erases the tenant file, the other place that names them, before it serves.
func queueErasure(ctx context.Context, q *controldb.Queries, user string, now time.Time) error {
	chats, err := q.ListUserChatKeys(ctx, user)
	if err != nil {
		return err
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(&serverv1.Erasure{UserId: user, ChatKeys: chats})
	if err != nil {
		return err
	}
	return q.ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
		Kind: serverv1.DeferredKind_DEFERRED_KIND_ERASURE, Key: user, DueAt: now.UnixMilli(), Payload: payload,
	})
}

// RequeueErasure queues the erasure of each of users, the deletions the log marks unfinished (store.Data's Unfinished),
// as every boot does before it serves (RFC §7.7). An erasure still queued stands as the deletion queued it, with its
// chats; one that is not, a deletion logged before deletions queued their erasure, is queued with none, since its chats
// went with its users row.
func RequeueErasure(ctx context.Context, control *database.File, users []string, now time.Time) error {
	return control.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for _, user := range users {
			payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(&serverv1.Erasure{UserId: user})
			if err != nil {
				return err
			}
			if err := q.ScheduleDeferredUnlessPending(ctx, controldb.ScheduleDeferredUnlessPendingParams{
				Kind: serverv1.DeferredKind_DEFERRED_KIND_ERASURE, Key: user, DueAt: now.UnixMilli(), Payload: payload,
			}); err != nil {
				return err
			}
		}
		return nil
	})
}

// closeWait bounds an erasure's wait for its tenant file's holders to let go. The ticker runs one row at a time, so a
// file held longer, by a window's upload for up to chats' processTimeout, fails the attempt and backs the row off
// instead of holding every doorbell and recheck behind it; the file stays closed to Open, so the retry waits only for
// the holders left. It is as long as a store's or FCM's call may take, the other handlers' bound.
const closeWait = 10 * time.Second

// Erasure runs deleted accounts' erasures (RFC §7.7).
type Erasure struct {
	control *database.File
	tenants *store.Tenants
	erase   store.Erase
}

// NewErasure returns the Erasure over control.db that closes tenant files in tenants, the server's one Tenants, and
// erases them with erase (replica.Erase).
func NewErasure(control *database.File, tenants *store.Tenants, erase store.Erase) *Erasure {
	return &Erasure{control: control, tenants: tenants, erase: erase}
}

// Run is the erasure's deferred handler. It runs RFC §7.7's steps in order, each one again on a retry, so a restart
// or a restore between any two finishes them: each finds its own done and goes on. The deletion's transaction did the
// first two: its cascade deleted the account's memberships, and it refuses the owner of a Space (C126), so none is
// owned. control.db keeps no suggestion cache rows or chat epochs yet; the cache brings those steps here, before the
// tenant file, from the payload's chats. Then the tenant file: closed to every holder, waiting closeWait at most, so
// nothing recreates it, then erased though its account has gone. Any error is not done, Close's or erase's
// context's end among them, and keeps the row to retry. The last step marks the deletion finished, and the ticker
// deletes the row after it.
func (e *Erasure) Run(ctx context.Context, _ string, payload []byte) error {
	var erasure serverv1.Erasure
	if err := proto.Unmarshal(payload, &erasure); err != nil {
		return err
	}
	user := erasure.UserId
	closing, cancel := context.WithTimeout(ctx, closeWait)
	defer cancel()
	if err := e.tenants.Close(closing, user); err != nil {
		return err
	}
	if err := e.erase(ctx, user); err != nil {
		return err
	}
	return e.control.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).FinishDeletion(ctx, controldb.FinishDeletionParams{
			UserID: user, FinishedAt: time.Now().UnixMilli(),
		})
	})
}
