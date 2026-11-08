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

	apiv1 "telephone.computer/shared/gen/api/v1"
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
	// product is the store's product id: Apple's, or Play's subscription product and base plan, "<product>/<base plan>".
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

// paying reports whether a state gives access while its period lasts.
func paying(s apiv1.SubscriptionStatus) bool {
	return s == apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE ||
		s == apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE
}

// settle is f as of now: a subscription whose store still calls it paying once its period is over has lapsed, and one
// that stopped paying gives no access past the moment the store said so.
func settle(f fact, now time.Time) fact {
	if paying(f.state) && !f.accessUntil.After(now) {
		f.state = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED
	}
	if !paying(f.state) && f.accessUntil.After(f.at) {
		f.accessUntil = f.at
	}
	return f
}

// monthBefore is the same day and time one month before t, in UTC, or that month's last day when it has no such day:
// when a monthly period ending at t began, which Google does not say, and Apple says only through a purchase date.
func monthBefore(t time.Time) time.Time {
	t = t.UTC()
	year, month, day := t.Date()
	first := time.Date(year, month-1, 1, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC)
	last := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(day, last)-1)
}

// earlier is the earlier of a and b; later the later.
func earlier(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

func later(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

// millis is a store's time in Unix milliseconds as a time, the zero time for 0, which a store sends for none.
func millis(ms int64) time.Time {
	if ms == 0 {
		return time.Time{}
	}
	return time.UnixMilli(ms)
}
