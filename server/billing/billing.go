// Package billing turns what the App Store and Google Play say about a Space's subscription into its entitlement
// (RFC §7.7, C134). It is the stores' boundary (RFC §8.3): each store has one decoder, which verifies what the store
// signed before reading it, so whatever passes is a typed fact the rest of the server trusts.
//   - The App Store signs everything it says as a compact JWS whose x5c chain ends at Apple's root: a notification
//     (App Store Server Notifications v2), a transaction the app sends, and the App Store Server API's answers.
//   - Google Play signs nothing it says: Pub/Sub pushes each Real-time Developer Notification with a Google-signed
//     OIDC token naming the push's service account, and the notification only says a purchase token changed, so the
//     token is read again from the Play Developer API, over TLS, as the owner's service account.
//
// A refusal is one of the Err values, which names what failed and quotes nothing of what the store or the caller
// sent.
package billing

import (
	"errors"
	"time"

	"context"
	"database/sql"

	"google.golang.org/protobuf/proto"

	"telephone.computer/server/authz"
	apiv1 "telephone.computer/shared/gen/api/v1"

	billingdb "telephone.computer/server/billing/gen"

	serverv1 "telephone.computer/server/gen/server/v1"
)

// Why what a store, or a caller on its behalf, sent is refused. Each text names the check alone.
var (
	ErrMalformed   = errors.New("not a record its store signs, in the shape its store gives")
	ErrChain       = errors.New("the record's certificate chain is not the App Store's")
	ErrSignature   = errors.New("the record's signature does not verify")
	ErrFuture      = errors.New("the record is dated ahead of the server's clock")
	ErrWrongApp    = errors.New("the record is for another app")
	ErrNotRenewing = errors.New("the record is not an auto-renewable subscription")
	ErrEnvironment = errors.New("the record is from a store environment the server does not accept")
)

// skew is how far ahead of the server's clock a store may date what it signs: further ahead is forged, or a clock
// far off, and either way not to be believed.
const skew = 5 * time.Minute

// fact is what a store says about one subscription at one moment, once its decoder has checked it.
type fact struct {
	store apiv1.Store
	// ref names the subscription at its store: Apple's original transaction id, which stays the same through renewals
	// and plan changes, or the Play purchase token.
	ref string
	// user is the payer as the app named them to the store at purchase, which no store checks: Apple's
	// appAccountToken, Play's obfuscatedExternalAccountId. Empty when the app named no one, for a subscription bought
	// outside it.
	user string
	// product is the store's product id: Apple's, or Play's subscription product and base plan, "<product>/<base
	// plan>".
	product string
	// plan is the plan product pays for, as STORE_PRODUCTS lists it: the server's reading, not the store's, unspecified
	// until the service finds the product among those it sells.
	plan  apiv1.Plan
	state apiv1.SubscriptionStatus
	// accessUntil is when the subscription's access ends, or ended: never later than at once it stopped paying.
	accessUntil time.Time
	// periodStart is when the billing period it is in began, from which a Space's usage counts (BI-4).
	periodStart time.Time
	// at is when the store said it, which orders facts: an older one never undoes a newer one.
	at time.Time
	// replaces is the subscription this one replaces at its store, a Play linked purchase token, or empty.
	replaces string
}

// isPaying reports whether a state gives access while its period lasts.
func isPaying(s apiv1.SubscriptionStatus) bool {
	return s == apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE ||
		s == apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE
}

// settle is f as of now: a subscription whose store still calls it paying once its period is over has lapsed, and one
// that stopped paying gives no access past the moment the store said so.
func settle(f fact, now time.Time) fact {
	if isPaying(f.state) && !f.accessUntil.After(now) {
		f.state = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED
	}
	if !isPaying(f.state) && f.accessUntil.After(f.at) {
		f.accessUntil = f.at
	}
	return f
}

// findMonthBefore returns the same day and time one month before t, in UTC, or that month's last day when it has no
// such day: when a monthly period ending at t began, which Google does not say, and Apple says only through a purchase
// date.
func findMonthBefore(t time.Time) time.Time {
	t = t.UTC()
	year, month, day := t.Date()
	first := time.Date(year, month-1, 1, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC)
	last := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(day, last)-1)
}

// pickEarlier returns the earlier of a and b; pickLater the later.
func pickEarlier(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

func pickLater(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

// parseMillis returns a store's time in Unix milliseconds as a time, the zero time for 0, which a store sends for none.
func parseMillis(ms int64) time.Time {
	if ms == 0 {
		return time.Time{}
	}
	return time.UnixMilli(ms)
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
		row, err = billingdb.New(tx).ReadStoreSubscription(ctx, billingdb.ReadStoreSubscriptionParams{Store: store, Ref: ref})
		return err
	})
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return nil
	case err != nil:
		return err
	case !isPaying(row.Status) || row.AccessUntil > now.UnixMilli():
		return nil
	}
	f, found, err := s.readCurrent(ctx, row, now)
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
	if f.plan, sold = s.findPlan(f); !sold {
		f.plan = row.Plan
	}
	return s.control.Write(ctx, func(tx *sql.Tx) error {
		_, _, err := recordFact(ctx, tx, f, now)
		return err
	})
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

// readCurrent is what row's store says now of its subscription, and false when it knows none, or its payment is
// pending.
func (s *Service) readCurrent(ctx context.Context, row billingdb.StoreSubscription, now time.Time) (fact, bool, error) {
	switch {
	case row.Store == apiv1.Store_STORE_APP_STORE && s.apple != nil:
		return s.fetchAppleCurrent(ctx, row.Ref, now)
	case row.Store == apiv1.Store_STORE_GOOGLE_PLAY && s.play != nil:
		f, found, err := s.fetchPlayCurrent(ctx, row.Ref, apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED, now)
		if errors.Is(err, ErrPending) {
			return fact{}, false, nil
		}
		return f, found, err
	}
	return fact{}, false, errStoreOff
}
