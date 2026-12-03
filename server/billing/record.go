package billing

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"google.golang.org/protobuf/proto"

	billingdb "telephone.computer/server/billing/gen"
	serverv1 "telephone.computer/server/gen/server/v1"
	controldb "telephone.computer/server/store/control/gen"
)

// scheduleRecheck schedules, in tx, the recheck of the subscription in row when its access ends: the deferred work that
// asks its store about it then, so a renewal whose notification never came is not lost, and a renewal that never
// happened lapses it. Its payload names the subscription. Its key is the row's recheck_key, one per subscription so
// scheduling it again replaces it; the handler reads only the payload. The control.db trigger
// store_subscription_recheck deletes the recheck by the same column with its subscription, and so with its payer's
// account, which a Play ref, a purchase token, must not outlive.
func scheduleRecheck(ctx context.Context, tx *sql.Tx, row billingdb.StoreSubscription) error {
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(&serverv1.StoreRecheck{
		Store: row.Store, Ref: row.Ref,
	})
	if err != nil {
		return err
	}
	return controldb.New(tx).ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
		Kind: serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK, Key: row.RecheckKey, DueAt: row.AccessUntil,
		Payload: payload,
	})
}

// recordFact writes what f says, in tx at now: the subscription, unless its store said something newer before; then the
// entitlement and plan of the Space it pays for, bumping its members' state versions when either changed; and, while
// it pays, its recheck when its access ends. It returns the subscription as it stands, and false when there is none:
// its payer has no account here, so it pays for nothing.
func recordFact(ctx context.Context, tx *sql.Tx, f fact, now time.Time) (billingdb.StoreSubscription, bool, error) {
	q := billingdb.New(tx)
	key := billingdb.ReadStoreSubscriptionParams{Store: f.store, Ref: f.ref}
	user := f.user
	row, err := q.ReadStoreSubscription(ctx, key)
	switch {
	case err == nil:
		user = row.UserID
	case !errors.Is(err, sql.ErrNoRows):
		return row, false, err
	default:
		if known, err := q.CheckUserExists(ctx, user); err != nil || !known {
			return row, false, err
		}
	}
	changed, err := q.PutStoreSubscription(ctx, billingdb.PutStoreSubscriptionParams{
		Store: f.store, Ref: f.ref, UserID: user, Product: f.product, Plan: f.plan, Status: f.state,
		AccessUntil: f.accessUntil.UnixMilli(), PeriodStart: f.periodStart.UnixMilli(), SaidAt: f.at.UnixMilli(),
		Replaces: f.replaces,
	})
	if err == nil {
		row, err = q.ReadStoreSubscription(ctx, key)
	}
	if err != nil || changed == 0 {
		return row, err == nil, err
	}
	if row.SpaceID.Valid {
		if _, err := entitle(ctx, tx, row.SpaceID.String, now); err != nil {
			return row, false, err
		}
	}
	if isPaying(row.Status) && row.AccessUntil > now.UnixMilli() {
		err = scheduleRecheck(ctx, tx, row)
	}
	return row, err == nil, err
}

// recordLink has the subscription in row pay for space, in tx at now, unless it pays for another Space, or another
// subscription gives space access now. One that pays for space already changes nothing.
func recordLink(ctx context.Context, tx *sql.Tx, row *billingdb.StoreSubscription, space string, now time.Time) error {
	switch {
	case row.SpaceID.Valid && row.SpaceID.String == space:
		return nil
	case row.SpaceID.Valid:
		return errOtherSpace
	}
	q := billingdb.New(tx)
	paid, err := q.CheckSpacePaidByAnother(ctx, billingdb.CheckSpacePaidByAnotherParams{
		SpaceID: space, Store: row.Store, Ref: row.Ref, Now: now.UnixMilli(),
	})
	switch {
	case err != nil:
		return err
	case paid:
		return errSpacePaid
	}
	if _, err := q.LinkStoreSubscription(ctx, billingdb.LinkStoreSubscriptionParams{
		SpaceID: space, Store: row.Store, Ref: row.Ref,
	}); err != nil {
		return err
	}
	row.SpaceID = sql.NullString{String: space, Valid: true}
	_, err = entitle(ctx, tx, space, now)
	return err
}
