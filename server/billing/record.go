package billing

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"google.golang.org/protobuf/proto"

	"telephone.computer/server/authz"
	billingdb "telephone.computer/server/billing/gen"
	serverv1 "telephone.computer/server/gen/server/v1"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// schedule schedules, in tx, the recheck of the subscription in row when its access ends: the deferred work that asks
// its store about it then, so a renewal whose notification never came is not lost, and a renewal that never happened
// lapses it. Its payload names the subscription. Its key, one per subscription so scheduling it again replaces it, is
// the store's stored name, as every stored copy of a Store, and the ref; the handler reads only the payload. The
// control.db trigger store_subscription_recheck builds the same key to delete the recheck with its subscription, and
// so with its payer's account, which a Play ref, a purchase token, must not outlive.
func schedule(ctx context.Context, tx *sql.Tx, row billingdb.StoreSubscription) error {
	store, err := row.Store.Value()
	if err != nil {
		return err
	}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(&serverv1.StoreRecheck{
		Store: row.Store, Ref: row.Ref,
	})
	if err != nil {
		return err
	}
	return controldb.New(tx).ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
		Kind: serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK, Key: store.(string) + "/" + row.Ref,
		DueAt: row.AccessUntil, Payload: payload,
	})
}

// record writes what f says, in tx at now: the subscription, unless its store said something newer before; then the
// entitlement and plan of the Space it pays for, bumping its members' state versions when either changed; and, while
// it pays, its recheck when its access ends. It returns the subscription as it stands, and false when there is none:
// its payer has no account here, so it pays for nothing.
func record(ctx context.Context, tx *sql.Tx, f fact, now time.Time) (billingdb.StoreSubscription, bool, error) {
	q := billingdb.New(tx)
	key := billingdb.StoreSubscriptionParams{Store: f.store, Ref: f.ref}
	user := f.user
	row, err := q.StoreSubscription(ctx, key)
	switch {
	case err == nil:
		user = row.UserID
	case !errors.Is(err, sql.ErrNoRows):
		return row, false, err
	default:
		if known, err := q.UserExists(ctx, user); err != nil || !known {
			return row, false, err
		}
	}
	changed, err := q.PutStoreSubscription(ctx, billingdb.PutStoreSubscriptionParams{
		Store: f.store, Ref: f.ref, UserID: user, Product: f.product, Plan: f.plan, Status: f.state,
		AccessUntil: f.accessUntil.UnixMilli(), PeriodStart: f.periodStart.UnixMilli(), SaidAt: f.at.UnixMilli(),
		Replaces: f.replaces,
	})
	if err == nil {
		row, err = q.StoreSubscription(ctx, key)
	}
	if err != nil || changed == 0 {
		return row, err == nil, err
	}
	if row.SpaceID.Valid {
		if _, err := entitle(ctx, tx, row.SpaceID.String, now); err != nil {
			return row, false, err
		}
	}
	if paying(row.Status) && row.AccessUntil > now.UnixMilli() {
		err = schedule(ctx, tx, row)
	}
	return row, err == nil, err
}

// link has the subscription in row pay for space, in tx at now, unless it pays for another Space, or another
// subscription gives space access now. One that pays for space already changes nothing.
func link(ctx context.Context, tx *sql.Tx, row *billingdb.StoreSubscription, space string, now time.Time) error {
	switch {
	case row.SpaceID.Valid && row.SpaceID.String == space:
		return nil
	case row.SpaceID.Valid:
		return errOtherSpace
	}
	q := billingdb.New(tx)
	paid, err := q.SpacePaidByAnother(ctx, billingdb.SpacePaidByAnotherParams{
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

// entitle sets, in tx at now, how long space is paid for and its plan from the subscriptions that pay for it, and
// moves its members' state versions when either changed, reporting whether it did. A grant with no end keeps paying
// for it.
func entitle(ctx context.Context, tx *sql.Tx, space string, now time.Time) (bool, error) {
	q := billingdb.New(tx)
	until, err := q.EntitleSpace(ctx, space)
	if err != nil {
		return false, err
	}
	planned, err := q.PlanSpace(ctx, space)
	if err != nil || until+planned == 0 {
		return false, err
	}
	return true, authz.BumpMembers(ctx, tx, space, now)
}

// EndGrants ends every grant with no end, which only the payment bypass gives, for a server whose bypass is off: each
// Space a grant paid for is paid for until now, then as its subscriptions say, and its members' state versions move.
// It returns how many it ended.
func (s *Service) EndGrants(ctx context.Context) (int, error) {
	var ended []string
	err := s.control.Write(ctx, func(tx *sql.Tx) (err error) {
		now := time.Now()
		if ended, err = billingdb.New(tx).EndGrants(ctx, now.UnixMilli()); err != nil {
			return err
		}
		for _, space := range ended {
			moved, err := entitle(ctx, tx, space, now)
			if err == nil && !moved {
				err = authz.BumpMembers(ctx, tx, space, now)
			}
			if err != nil {
				return err
			}
		}
		return nil
	})
	return len(ended), err
}

// Recheck asks the store about the subscription its StoreRecheck payload names, once its paid period has ended, and
// records the answer: a renewal whose notification never came, or a lapse. A subscription renewed or stopped since, or
// gone with its payer's account, needs nothing. One its store knows no more, or whose payment is pending, lapses; a
// store out of reach, or turned off, is asked again with deferred's backoff, and the deferred-queue age alert finds one
// that stays so. A product no longer sold keeps the plan it paid for.
func (s *Service) Recheck(ctx context.Context, _ string, payload []byte) error {
	var work serverv1.StoreRecheck
	if err := proto.Unmarshal(payload, &work); err != nil {
		return err
	}
	store, ref := work.GetStore(), work.GetRef()
	now := time.Now()
	var row billingdb.StoreSubscription
	err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		row, err = billingdb.New(tx).StoreSubscription(ctx, billingdb.StoreSubscriptionParams{Store: store, Ref: ref})
		return err
	})
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return nil
	case err != nil:
		return err
	case !paying(row.Status) || row.AccessUntil > now.UnixMilli():
		return nil
	}
	f, found, err := s.current(ctx, row, now)
	if err != nil {
		return err
	}
	if !found {
		f = fact{
			store: row.Store, ref: row.Ref, user: row.UserID, product: row.Product,
			state: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, accessUntil: time.UnixMilli(row.AccessUntil),
			periodStart: time.UnixMilli(row.PeriodStart), at: now,
		}
	}
	var sold bool
	if f.plan, sold = s.plan(f); !sold {
		f.plan = row.Plan
	}
	return s.control.Write(ctx, func(tx *sql.Tx) error {
		_, _, err := record(ctx, tx, f, now)
		return err
	})
}

// current is what row's store says now of its subscription, and false when it knows none, or its payment is pending.
func (s *Service) current(ctx context.Context, row billingdb.StoreSubscription, now time.Time) (fact, bool, error) {
	switch {
	case row.Store == apiv1.Store_STORE_APP_STORE && s.apple != nil:
		return s.appleCurrent(ctx, row.Ref, now)
	case row.Store == apiv1.Store_STORE_GOOGLE_PLAY && s.play != nil:
		f, found, err := s.playCurrent(ctx, row.Ref, apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED, now)
		if errors.Is(err, ErrPending) {
			return fact{}, false, nil
		}
		return f, found, err
	}
	return fact{}, false, errStoreOff
}
