package billing

import (
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
)

// webhookCase is a post to a store's webhook, and the status it answers.
type webhookCase struct {
	apple         bool
	body          func(now time.Time) []byte
	authorization func(now time.Time) string
	keys          bool // Google's keys are fetched
	status        int
}

var webhookCases = map[string]webhookCase{
	"Apple: not JSON":       {apple: true, body: func(time.Time) []byte { return []byte("{") }, status: 400},
	"Apple: no payload":     {apple: true, body: func(time.Time) []byte { return []byte(`{}`) }, status: 400},
	"Apple: over 64 KiB":    {apple: true, body: func(time.Time) []byte { return make([]byte, 64<<10+1) }, status: 413},
	"Apple: not its record": {apple: true, body: func(time.Time) []byte { return []byte(`{"signedPayload":"a.b.c"}`) }, status: 400},
	"Apple: another chain": {apple: true, status: 401, body: func(now time.Time) []byte {
		return encodeJSON(map[string]any{"signedPayload": signPayload(untrusted, MakeAppleNotification("x", "TEST", "", now, "", "", 0))})
	}},
	"Apple: dated ahead": {apple: true, status: 401, body: func(now time.Time) []byte {
		return buildAppleBody("x", "TEST", "", now.Add(time.Hour), nil, nil, 0)
	}},
	"Apple: a test": {apple: true, status: 200, body: func(now time.Time) []byte {
		return buildAppleBody("x", "TEST", "", now, nil, nil, 0)
	}},
	"Apple: another app's": {apple: true, status: 200, body: func(now time.Time) []byte {
		return buildAppleBody("x", "DID_RENEW", "", now, MakeAppleTransaction("computer.other", apple1, product, ana, now, now.Add(month), now), nil, 0)
	}},
	"Apple: a payer with no account here": {apple: true, status: 200, body: func(now time.Time) []byte {
		return buildAppleBody("x", "SUBSCRIBED", "", now, MakeAppleTransaction(bundle, apple1, product, "f00dfeed-0000-4000-8000-000000000000", now, now.Add(month), now), nil, 0)
	}},
	"Google: no token": {body: func(time.Time) []byte { return encodePush("x", MakePlayChange(packageName, purchaseToken, 2)) },
		authorization: func(time.Time) string { return "" }, status: 401},
	"Google: another subscription's token": {body: func(time.Time) []byte { return encodePush("x", MakePlayChange(packageName, purchaseToken, 2)) },
		authorization: func(now time.Time) string { return signPushToken(now, "https://elsewhere.test/push") }, keys: true, status: 401},
	"Google: not a push": {body: func(time.Time) []byte { return []byte(`{"message":{}}`) }, keys: true, status: 400},
	"Google: another app's": {body: func(time.Time) []byte { return encodePush("x", MakePlayChange("computer.other", purchaseToken, 2)) },
		keys: true, status: 200},
}

// A webhook refuses what its store did not send, by status, and answers 200, changing nothing, for a notification
// that changes no subscription here, so the store sends it no more. With the stores off, it answers 503.
func TestWebhooksRefuseWhatTheStoreDidNotSend(t *testing.T) {
	t.Parallel()
	for name, tc := range webhookCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				now := time.Now()
				var exchanges []stub.Exchange
				if tc.keys {
					exchanges = append(exchanges, serveGoogleKeys())
				}
				b, err := newBench(t.Context(), func() *database.File { return control.Open(t) }, stub.New(t, exchanges...))
				if err != nil {
					t.Fatal(err)
				}
				h, authorization := b.s.ServeGoogleWebhook, signPushToken(now, pushAudience)
				if tc.apple {
					h, authorization = b.s.ServeAppleWebhook, ""
				} else if tc.authorization != nil {
					authorization = tc.authorization(now)
				}
				if status := b.post(h, tc.body(now), authorization); status != tc.status {
					t.Errorf("the webhook answers %d, want %d", status, tc.status)
				}
				if _, err := b.describeState(t.Context(), apiv1.Store_STORE_APP_STORE, apple1); err == nil {
					t.Error("the webhook recorded a subscription")
				}
			})
		})
	}
	off := New(config.StoreBilling{}, control.Open(t), nil, nil, nil, logging.New(io.Discard))
	b := &bench{s: off}
	if got := []int{b.post(off.ServeAppleWebhook, nil, ""), b.post(off.ServeGoogleWebhook, nil, "")}; !slices.Equal(got,
		[]int{http.StatusServiceUnavailable, http.StatusServiceUnavailable}) {
		t.Errorf("with the stores off the webhooks answer %v, want 503 each", got)
	}
}

const day = 24 * time.Hour

// appleStep is a notification Apple posts at an offset from the test's start, and what the subscription and family
// are once it is applied: the row's status and when its access ends, as offsets too.
type appleStep struct {
	name              string
	id, kind, subtype string
	at, expires       time.Duration
	grace, revoked    time.Duration // 0 for none
	status            apiv1.SubscriptionStatus
	until             time.Duration
	paid              bool // whether family is paid for after it
	unchanged         bool // the step changes nothing: an older word, or a redelivery
}

// appleSteps take one subscription through every App Store state, in the order Apple might say them.
var appleSteps = []appleStep{
	{name: "renewed", id: "n1", kind: "DID_RENEW", at: -5 * time.Hour, expires: 40 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: 40 * day, paid: true},
	{name: "an older expiry", id: "n0", kind: "EXPIRED", subtype: "VOLUNTARY", at: -6 * time.Hour, expires: 10 * day,
		unchanged: true},
	{name: "in a grace period", id: "n2", kind: "DID_FAIL_TO_RENEW", subtype: "GRACE_PERIOD", at: -4 * time.Hour,
		expires: 40 * day, grace: 56 * day, status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE, until: 56 * day,
		paid: true},
	{name: "the grace period over", id: "n3", kind: "GRACE_PERIOD_EXPIRED", at: -3 * time.Hour, expires: 40 * day,
		grace: 56 * day, status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, until: -3 * time.Hour},
	{name: "recovered", id: "n4", kind: "DID_RENEW", subtype: "BILLING_RECOVERY", at: -2 * time.Hour, expires: 70 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: 70 * day, paid: true},
	{name: "refunded", id: "n5", kind: "REFUND", at: -time.Hour, expires: 70 * day, revoked: -time.Hour,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED, until: -time.Hour},
	{name: "the recovery again", id: "n4", kind: "DID_RENEW", subtype: "BILLING_RECOVERY", at: -2 * time.Hour,
		expires: 70 * day, unchanged: true},
	{name: "revoked", id: "n6", kind: "REVOKE", at: -30 * time.Minute, expires: 70 * day, revoked: -30 * time.Minute,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REVOKED, until: -30 * time.Minute},
}

// Each App Store notification moves the subscription to the state it says, and the Space it pays for with it: paid
// for while the subscription gives access, unpaid once it stops. An older word, or a redelivery, changes nothing.
func TestAppleNotificationsMoveTheSubscriptionAndItsSpace(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		b, err := linkBench(t)
		if err != nil {
			t.Fatal(err)
		}
		time.Sleep(day) // the steps come after the purchase
		now := time.Now()
		before, err := b.describeState(t.Context(), apiv1.Store_STORE_APP_STORE, apple1)
		if err != nil {
			t.Fatal(err)
		}
		for _, step := range appleSteps {
			tx := MakeAppleTransaction(bundle, apple1, product, ana, now.Add(-20*day), now.Add(step.expires), now.Add(step.at))
			if step.revoked != 0 {
				tx["revocationDate"] = now.Add(step.revoked).UnixMilli()
			}
			var renewal map[string]any
			if step.grace != 0 {
				renewal = map[string]any{"originalTransactionId": apple1, "signedDate": now.Add(step.at).UnixMilli(),
					"gracePeriodExpiresDate": now.Add(step.grace).UnixMilli()}
			}
			body := buildAppleBody(step.id, step.kind, step.subtype, now.Add(step.at), tx, renewal, 0)
			if status := b.post(b.s.ServeAppleWebhook, body, ""); status != http.StatusOK {
				t.Fatalf("%s: the webhook answers %d, want 200", step.name, status)
			}
			after, err := b.describeState(t.Context(), apiv1.Store_STORE_APP_STORE, apple1)
			if err != nil {
				t.Fatal(err)
			}
			want := fmt.Sprintf("PLAN_TEAM %s until %d said %d space %s", step.status, now.Add(step.until).UnixMilli(),
				now.Add(step.at).UnixMilli(), family)
			if step.unchanged && after != before {
				t.Fatalf("%s: the subscription is %q; want it unchanged, %q", step.name, after, before)
			}
			if !step.unchanged && !strings.HasPrefix(after, want+" ") {
				t.Fatalf("%s: the subscription is %q; want %q", step.name, after, want)
			}
			if paid, err := b.describePaid(t.Context(), ben, family); err != nil ||
				!step.unchanged && strings.HasSuffix(paid, " unpaid") == step.paid {
				t.Errorf("%s: ben sees family %q, %v; want it paid for: %v", step.name, paid, err, step.paid)
			}
			time.Sleep(time.Second)
			before = after
		}
		rechecks, err := b.listRechecks(t.Context())
		want := fmt.Sprintf("app_store/%s at %d", apple1, now.Add(70*day).UnixMilli())
		if err != nil || len(rechecks) != 1 || rechecks[0] != want {
			t.Errorf("rechecks %q, %v; want the last paying step's, %q", rechecks, err, want)
		}
	})
}

// playStep is a Play notification, the purchase Play answers once it arrives, and the subscription's state after:
// paying until the purchase expires, or stopped when the step ran.
type playStep struct {
	name, id     string
	kind, voided int // a subscription notification's type, or 1 for a refund's voided purchase
	state        string
	expires      time.Duration // from the test's start
	status       apiv1.SubscriptionStatus
	redelivery   bool // the id was applied before: Play is not asked
}

// playSteps take one subscription through every Play state.
var playSteps = []playStep{
	{name: "renewed", id: "m1", kind: 2, state: "SUBSCRIPTION_STATE_ACTIVE", expires: 60 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE},
	{name: "the renewal again", id: "m1", redelivery: true},
	{name: "cancelled, to end at its period's end", id: "m2", kind: 3, state: "SUBSCRIPTION_STATE_CANCELED",
		expires: 60 * day, status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE},
	{name: "in a grace period", id: "m3", kind: 6, state: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", expires: 63 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE},
	{name: "on hold", id: "m4", kind: 5, state: "SUBSCRIPTION_STATE_ON_HOLD", expires: 63 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED},
	{name: "recovered", id: "m5", kind: 1, state: "SUBSCRIPTION_STATE_ACTIVE", expires: 90 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE},
	{name: "refunded", id: "m6", voided: 1, state: "SUBSCRIPTION_STATE_ACTIVE", expires: 90 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED},
	{name: "revoked", id: "m7", kind: 12, state: "SUBSCRIPTION_STATE_EXPIRED", expires: 90 * day,
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REVOKED},
}

// Each Play notification moves the subscription to the state Play then reports, or a refund or revocation imposes,
// and its Space with it; a redelivery changes nothing and costs no call to Play.
func TestPlayNotificationsMoveTheSubscriptionAndItsSpace(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		exchanges := append(answerPlaySubscription(200, "SUBSCRIPTION_STATE_ACTIVE")(start), serveGoogleKeys())
		for _, step := range playSteps {
			if !step.redelivery {
				exchanges = append(exchanges, playStore.AnswerPurchase(purchaseToken, 200,
					buildPlayBody(step.state, "team", ana, start.Add(step.expires), nil)))
			}
		}
		b, err := newBench(t.Context(), func() *database.File { return control.Open(t) }, stub.New(t, exchanges...))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
			SpaceId: family, Purchase: makePlayPurchase(start),
		}); err != nil {
			t.Fatal(err)
		}
		before, err := b.describeState(t.Context(), apiv1.Store_STORE_GOOGLE_PLAY, purchaseToken)
		if err != nil {
			t.Fatal(err)
		}
		for _, step := range playSteps {
			time.Sleep(time.Minute)
			now := time.Now()
			n := MakePlayChange(packageName, purchaseToken, step.kind)
			if step.voided != 0 {
				n = map[string]any{"packageName": packageName, "voidedPurchaseNotification": map[string]any{
					"purchaseToken": purchaseToken, "orderId": "GPA.1", "productType": 1, "refundType": 1}}
			}
			if status := b.post(b.s.ServeGoogleWebhook, encodePush(step.id, n), signPushToken(now, pushAudience)); status != http.StatusOK {
				t.Fatalf("%s: the webhook answers %d, want 200", step.name, status)
			}
			after, err := b.describeState(t.Context(), apiv1.Store_STORE_GOOGLE_PLAY, purchaseToken)
			if err != nil {
				t.Fatal(err)
			}
			until := now
			if isPaying(step.status) {
				until = start.Add(step.expires)
			}
			want := fmt.Sprintf("PLAN_TEAM %s until %d said %d space %s ", step.status, until.UnixMilli(),
				now.UnixMilli(), family)
			if step.redelivery && after != before || !step.redelivery && !strings.HasPrefix(after, want) {
				t.Fatalf("%s: the subscription is %q; want %q, or as it was for a redelivery", step.name, after, want)
			}
			before = after
		}
	})
}

// A Play purchase that replaces another, an upgrade, pays for the Space the one it replaces paid for, with its own
// plan; the replaced purchase lapsing leaves the Space paid for by the new one.
func TestAPlayUpgradePaysForTheSpaceOfThePurchaseItReplaces(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		now := time.Now()
		const upgraded = "token-of-the-upgrade"
		b, err := newBench(t.Context(), func() *database.File { return control.Open(t) }, stub.New(t,
			playStore.AnswerAccess(now, "ya29.a"),
			playStore.AnswerPurchase(purchaseToken, 200, buildPlayBody("SUBSCRIPTION_STATE_ACTIVE", "personal", ana, now.Add(month), nil)),
			serveGoogleKeys(),
			playStore.AnswerPurchase(upgraded, 200, buildPlayBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, now.Add(2*month),
				map[string]any{"linkedPurchaseToken": purchaseToken})),
			playStore.AnswerPurchase(purchaseToken, 200, buildPlayBody("SUBSCRIPTION_STATE_EXPIRED", "personal", ana, now.Add(month), nil)),
		))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
			SpaceId: family, Purchase: makePlayPurchase(now),
		}); err != nil {
			t.Fatal(err)
		}
		for i, token := range []string{upgraded, purchaseToken} {
			push := encodePush(fmt.Sprint("u", i), MakePlayChange(packageName, token, []int{4, 13}[i]))
			if status := b.post(b.s.ServeGoogleWebhook, push, signPushToken(now, pushAudience)); status != http.StatusOK {
				t.Fatalf("push %d answers %d, want 200", i, status)
			}
		}
		want := fmt.Sprintf("PLAN_TEAM until %d", now.Add(2*month).UnixMilli())
		if paid, err := b.describePaid(t.Context(), ben, family); err != nil || paid != want {
			t.Errorf("family is %q, %v; want %q", paid, err, want)
		}
		old, err := b.describeState(t.Context(), apiv1.Store_STORE_GOOGLE_PLAY, purchaseToken)
		if err != nil || !strings.HasPrefix(old, "PLAN_PERSONAL SUBSCRIPTION_STATUS_LAPSED") {
			t.Errorf("the replaced purchase is %q, %v; want it lapsed", old, err)
		}
	})
}

// Notifications applied at once, as Apple's retries and new notifications arrive together, leave the subscription as
// the newest says, whatever order they commit in.
func TestNotificationsAtOnceLeaveTheNewestWord(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		b, err := linkBench(t)
		if err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Hour) // the notifications come after the purchase
		now := time.Now()
		const notifications = 8
		var wg sync.WaitGroup
		statuses := make([]int, notifications)
		for i := range notifications {
			at := now.Add(time.Duration(i-notifications) * time.Minute)
			tx := MakeAppleTransaction(bundle, apple1, product, ana, now.Add(-day), now.Add(time.Duration(30+i)*day), at)
			body := buildAppleBody(fmt.Sprint("race-", i), "DID_RENEW", "", at, tx, nil, 0)
			wg.Go(func() { statuses[i] = b.post(b.s.ServeAppleWebhook, body, "") })
		}
		wg.Wait()
		got, err := b.describeState(t.Context(), apiv1.Store_STORE_APP_STORE, apple1)
		want := fmt.Sprintf("PLAN_TEAM SUBSCRIPTION_STATUS_ACTIVE until %d said %d", now.Add(37*day).UnixMilli(),
			now.Add(-time.Minute).UnixMilli())
		if err != nil || !strings.HasPrefix(got, want) || fmt.Sprint(statuses) != "[200 200 200 200 200 200 200 200]" {
			t.Errorf("the subscription is %q, %v, answering %v; want %q, all 200", got, err, statuses, want)
		}
		paid, err := b.describePaid(t.Context(), ben, family)
		if err != nil || paid != fmt.Sprintf("PLAN_TEAM until %d", now.Add(37*day).UnixMilli()) {
			t.Errorf("family is %q, %v; want it paid for as the newest says", paid, err)
		}
	})
}

// linkBench returns a bench whose App Store subscription apple1, bought by ana now, active for a month, pays for
// family.
func linkBench(t *testing.T) (*bench, error) {
	now := time.Now()
	b, err := newBench(t.Context(), func() *database.File { return control.Open(t) },
		stub.New(t, answerAppleSubscription(apple1, product, ana)(now)...))
	if err != nil {
		return nil, err
	}
	_, err = b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
		SpaceId: family, Purchase: signApplePurchase(apple1, product, ana, signTrusted)(now),
	})
	return b, err
}
