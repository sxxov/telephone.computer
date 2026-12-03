package billing

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

const (
	packageName   = "computer.telephone.test"
	purchaseToken = "token-of-a-play-purchase"
)

func encodeJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

func encodePush(id string, n map[string]any) []byte {
	b, err := PushBody(id, n)
	if err != nil {
		panic(err)
	}
	return b
}

// A notification names the token whose subscription changed, and the state a refund or a revocation imposes; one
// that changes no subscription of this app's names none.
func TestPlayNotificationsNameTheTokenThatChanged(t *testing.T) {
	t.Parallel()
	voided := map[string]any{"packageName": packageName, "voidedPurchaseNotification": map[string]any{
		"purchaseToken": purchaseToken, "orderId": "GPA.1", "productType": 1, "refundType": 1,
	}}
	voidedProduct := map[string]any{"packageName": packageName, "voidedPurchaseNotification": map[string]any{
		"purchaseToken": purchaseToken, "orderId": "GPA.1", "productType": 2, "refundType": 1,
	}}
	test := map[string]any{"packageName": packageName, "testNotification": map[string]any{"version": "1.0"}}
	for name, c := range map[string]struct {
		body     []byte
		ok       bool
		override apiv1.SubscriptionStatus
		want     error
	}{
		"renewed":                 {encodePush("m-1", MakePlayChange(packageName, purchaseToken, 2)), true, 0, nil},
		"revoked":                 {encodePush("m-1", MakePlayChange(packageName, purchaseToken, 12)), true, apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REVOKED, nil},
		"a subscription refunded": {encodePush("m-1", voided), true, apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED, nil},
		"a product refunded":      {encodePush("m-1", voidedProduct), false, 0, nil},
		"a test":                  {encodePush("m-1", test), false, 0, nil},
		"another app's":           {encodePush("m-1", MakePlayChange("com.example.other", purchaseToken, 2)), false, 0, nil},
		"no message id":           {encodePush("", MakePlayChange(packageName, purchaseToken, 2)), false, 0, ErrMalformed},
		"data that is not base64": {[]byte(`{"message":{"data":"%%","messageId":"m-1"}}`), false, 0, ErrMalformed},
		"not JSON":                {[]byte(`<html>`), false, 0, ErrMalformed},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := googlePlayParser{packageName: packageName}.parseNotification(c.body)
			if !errors.Is(err, c.want) || got.ok != c.ok || got.override != c.override {
				t.Fatalf("notification: %+v, %v; want ok %v, override %s, %v", got, err, c.ok, c.override, c.want)
			}
			if c.ok && (got.token != purchaseToken || got.id != "m-1") {
				t.Errorf("the change is %+v", got)
			}
		})
	}
}

// Each state Play reports, and when its access ends; a pending payment entitles nothing yet.
func TestPlayStatesGiveTheirAccess(t *testing.T) {
	t.Parallel()
	const (
		active   = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE
		grace    = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE
		lapsed   = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED
		refunded = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED
		none     = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED
	)
	for name, c := range map[string]struct {
		state    string
		expires  time.Time
		override apiv1.SubscriptionStatus
		want     apiv1.SubscriptionStatus
		until    time.Time
		err      error
	}{
		"active":                       {"SUBSCRIPTION_STATE_ACTIVE", renews, none, active, renews, nil},
		"cancelled, to its period end": {"SUBSCRIPTION_STATE_CANCELED", renews, none, active, renews, nil},
		"in a grace period":            {"SUBSCRIPTION_STATE_IN_GRACE_PERIOD", renews, none, grace, renews, nil},
		"on hold":                      {"SUBSCRIPTION_STATE_ON_HOLD", renews, none, lapsed, now, nil},
		"paused":                       {"SUBSCRIPTION_STATE_PAUSED", renews, none, lapsed, now, nil},
		"expired":                      {"SUBSCRIPTION_STATE_EXPIRED", expired, none, lapsed, expired, nil},
		"active, but its end past":     {"SUBSCRIPTION_STATE_ACTIVE", expired, none, lapsed, expired, nil},
		"refunded":                     {"SUBSCRIPTION_STATE_ACTIVE", renews, refunded, refunded, now, nil},
		"pending":                      {"SUBSCRIPTION_STATE_PENDING", renews, none, none, time.Time{}, ErrPending},
		"pending, then cancelled":      {"SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED", renews, none, none, time.Time{}, ErrPending},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			body := encodeJSON(MakePlayPurchase(c.state, "space1", "team", payer, c.expires))
			f, err := googlePlayParser{packageName: packageName}.parsePurchase(purchaseToken, body, c.override, now)
			if !errors.Is(err, c.err) || f.state != c.want || !f.accessUntil.Equal(c.until) {
				t.Fatalf("purchase: %s until %v, %v; want %s until %v, %v", f.state, f.accessUntil, err, c.want, c.until,
					c.err)
			}
			if c.err == nil && (f.ref != purchaseToken || f.user != payer || f.product != "space1/team" ||
				f.store != apiv1.Store_STORE_GOOGLE_PLAY || !f.at.Equal(now) ||
				!f.periodStart.Equal(findMonthBefore(c.expires))) {
				t.Errorf("the fact is %+v", f)
			}
		})
	}
}

// A purchase that replaces another names it, and one Play gives no product, plan or expiry for is refused.
func TestPlayPurchasesNameWhatTheyReplace(t *testing.T) {
	t.Parallel()
	replacing := MakePlayPurchase("SUBSCRIPTION_STATE_ACTIVE", "space1", "company", payer, renews)
	replacing["linkedPurchaseToken"] = "token-it-replaces"
	f, err := googlePlayParser{packageName: packageName}.parsePurchase(purchaseToken, encodeJSON(replacing), 0, now)
	if err != nil || f.replaces != "token-it-replaces" {
		t.Errorf("purchase: %+v, %v; want it to replace token-it-replaces", f, err)
	}
	for name, body := range map[string]map[string]any{
		"no line item": {"subscriptionState": "SUBSCRIPTION_STATE_ACTIVE", "lineItems": []any{}},
		"no base plan": {"subscriptionState": "SUBSCRIPTION_STATE_ACTIVE", "lineItems": []any{
			map[string]any{"productId": "space1", "expiryTime": renews.Format(time.RFC3339)},
		}},
		"no expiry": {"subscriptionState": "SUBSCRIPTION_STATE_ACTIVE", "lineItems": []any{
			map[string]any{"productId": "space1", "offerDetails": map[string]any{"basePlanId": "team"}},
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			p := googlePlayParser{packageName: packageName}
			if _, err := p.parsePurchase(purchaseToken, encodeJSON(body), 0, now); !errors.Is(err, ErrMalformed) {
				t.Errorf("purchase: %v, want %v", err, ErrMalformed)
			}
		})
	}
}

// A monthly period ending on a day its month before lacks begins on that month's last day.
func TestFindMonthBeforeKeepsToTheMonth(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{
		"2030-03-31T09:00:00Z": "2030-02-28T09:00:00Z",
		"2032-03-30T09:00:00Z": "2032-02-29T09:00:00Z",
		"2030-01-15T00:00:00Z": "2029-12-15T00:00:00Z",
		"2030-05-31T23:59:59Z": "2030-04-30T23:59:59Z",
	} {
		t.Run(in, func(t *testing.T) {
			t.Parallel()
			at, err := time.Parse(time.RFC3339, in)
			if err != nil {
				t.Fatal(err)
			}
			if got := findMonthBefore(at).Format(time.RFC3339); got != want {
				t.Errorf("monthBefore(%s) = %s, want %s", in, got, want)
			}
		})
	}
}
