package billing

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sqltx"
)

// recheckCase is a subscription active for an hour, paying for family, and what its store says when the server
// rechecks it once the hour is over: answered by exchanges, made at the start and at the recheck.
type recheckCase struct {
	purchase  func(start time.Time) apiv1server.Purchase
	store     apiv1.Store
	ref       string
	exchanges func(start, later time.Time) []httpstub.Exchange
	// What the subscription and family are after the recheck, and the rechecks left; until is from the recheck.
	status   apiv1.SubscriptionStatus
	until    time.Duration // from the start
	paid     bool
	rechecks int
}

// hourly is an App Store transaction bought by ana at start, active until an hour later, signed at signedAt.
// refuses is the handler of a kind of deferred work a purchase never schedules: it fails the work as what.
func refuses(what string) deferred.Handler {
	return func(context.Context, string, []byte) error { return errors.New(what) }
}

func hourly(start, expires, signedAt time.Time) map[string]any {
	return AppleTransaction(bundle, apple1, product, ana, start.Add(-time.Minute), expires, signedAt)
}

var recheckCases = map[string]recheckCase{
	"the App Store renewed it": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return appStore(signed(hourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []httpstub.Exchange {
			return []httpstub.Exchange{
				appleStatus(AppStoreProduction, apple1, hourly(start, start.Add(time.Hour), start), nil, appleActive),
				appleStatus(AppStoreProduction, apple1, hourly(start, start.Add(time.Hour+month), later), nil, appleActive),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: time.Hour + month, paid: true, rechecks: 1,
	},
	"the App Store let it expire": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return appStore(signed(hourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []httpstub.Exchange {
			return []httpstub.Exchange{
				appleStatus(AppStoreProduction, apple1, hourly(start, start.Add(time.Hour), start), nil, appleActive),
				appleStatus(AppStoreProduction, apple1, hourly(start, start.Add(time.Hour), later), nil, appleExpired),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, until: time.Hour,
	},
	"the App Store knows it no more": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return appStore(signed(hourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []httpstub.Exchange {
			return []httpstub.Exchange{
				appleStatus(AppStoreProduction, apple1, hourly(start, start.Add(time.Hour), start), nil, appleActive),
				appleUnknown(AppStoreProduction, apple1, 404), appleUnknown(AppStoreSandbox, apple1, 404),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, until: time.Hour,
	},
	"the App Store is out of reach": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return appStore(signed(hourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []httpstub.Exchange {
			return []httpstub.Exchange{
				appleStatus(AppStoreProduction, apple1, hourly(start, start.Add(time.Hour), start), nil, appleActive),
				appleUnknown(AppStoreProduction, apple1, 503),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: time.Hour, rechecks: 1,
	},
	"Play renewed it": {
		purchase: playBought, store: apiv1.Store_STORE_GOOGLE_PLAY, ref: purchaseToken,
		exchanges: func(start, later time.Time) []httpstub.Exchange {
			return []httpstub.Exchange{
				tokenExchange(start, "ya29.a"),
				purchaseRead(purchaseToken, 200, playBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, start.Add(time.Hour), nil)),
				tokenExchange(later, "ya29.b"),
				purchaseRead(purchaseToken, 200, playBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana,
					start.Add(time.Hour+month), nil)),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: time.Hour + month, paid: true, rechecks: 1,
	},
}

// Once a subscription's paid period ends, the deferred ticker asks its store about it: a renewal no notification
// brought pays on, a subscription the store lets expire or no longer knows lapses, and a store out of reach is asked
// again later. Until the store answers, the Space is paid for no further than the period that ended.
func TestTheStoreIsAskedAboutASubscriptionWhenItsPeriodEnds(t *testing.T) {
	t.Parallel()
	for name, tc := range recheckCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				later := start.Add(time.Hour + deferred.Interval)
				b, err := newBench(t.Context(), func() *sqltx.File { return control.Open(t) },
					httpstub.New(t, tc.exchanges(start, later)...))
				if err != nil {
					t.Fatal(err)
				}
				if _, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
					SpaceId: family, Purchase: tc.purchase(start),
				}); err != nil {
					t.Fatal(err)
				}
				time.Sleep(time.Until(later))
				ticker, err := deferred.New(b.f, map[serverv1.DeferredKind]deferred.Handler{
					serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: b.s.Recheck,
					serverv1.DeferredKind_DEFERRED_KIND_DOORBELL:      refuses("a purchase rings no device"),
					serverv1.DeferredKind_DEFERRED_KIND_ERASURE:       refuses("a purchase schedules no erasure"),
				}, logging.New(io.Discard))
				if err != nil {
					t.Fatal(err)
				}
				if err := ticker.Tick(t.Context()); err != nil {
					t.Fatal(err)
				}
				got, err := b.state(t.Context(), tc.store, tc.ref)
				want := fmt.Sprintf("PLAN_TEAM %s until %d", tc.status, start.Add(tc.until).UnixMilli())
				if err != nil || !strings.HasPrefix(got, want) {
					t.Errorf("after the recheck the subscription is %q, %v; want %q", got, err, want)
				}
				paid, err := b.paid(t.Context(), ana, family)
				if err != nil || strings.HasSuffix(paid, " unpaid") == tc.paid {
					t.Errorf("family is %q, %v; want it paid for: %v", paid, err, tc.paid)
				}
				if rechecks, err := b.rechecks(t.Context()); err != nil || len(rechecks) != tc.rechecks {
					t.Errorf("rechecks %q, %v; want %d", rechecks, err, tc.rechecks)
				}
			})
		})
	}
}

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
		return mustJSON(map[string]any{"signedPayload": mustSign(untrusted, AppleNotification("x", "TEST", "", now, "", "", 0))})
	}},
	"Apple: dated ahead": {apple: true, status: 401, body: func(now time.Time) []byte {
		return appleBody("x", "TEST", "", now.Add(time.Hour), nil, nil, 0)
	}},
	"Apple: a test": {apple: true, status: 200, body: func(now time.Time) []byte {
		return appleBody("x", "TEST", "", now, nil, nil, 0)
	}},
	"Apple: another app's": {apple: true, status: 200, body: func(now time.Time) []byte {
		return appleBody("x", "DID_RENEW", "", now, AppleTransaction("computer.other", apple1, product, ana, now, now.Add(month), now), nil, 0)
	}},
	"Apple: a payer with no account here": {apple: true, status: 200, body: func(now time.Time) []byte {
		return appleBody("x", "SUBSCRIBED", "", now, AppleTransaction(bundle, apple1, product, "f00dfeed-0000-4000-8000-000000000000", now, now.Add(month), now), nil, 0)
	}},
	"Google: no token": {body: func(time.Time) []byte { return mustPush("x", PlayChanged(packageName, purchaseToken, 2)) },
		authorization: func(time.Time) string { return "" }, status: 401},
	"Google: another subscription's token": {body: func(time.Time) []byte { return mustPush("x", PlayChanged(packageName, purchaseToken, 2)) },
		authorization: func(now time.Time) string { return pushToken(now, "https://elsewhere.test/push") }, keys: true, status: 401},
	"Google: not a push": {body: func(time.Time) []byte { return []byte(`{"message":{}}`) }, keys: true, status: 400},
	"Google: another app's": {body: func(time.Time) []byte { return mustPush("x", PlayChanged("computer.other", purchaseToken, 2)) },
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
				var exchanges []httpstub.Exchange
				if tc.keys {
					exchanges = append(exchanges, googleKeys())
				}
				b, err := newBench(t.Context(), func() *sqltx.File { return control.Open(t) }, httpstub.New(t, exchanges...))
				if err != nil {
					t.Fatal(err)
				}
				h, authorization := b.s.GoogleWebhook, pushToken(now, pushAudience)
				if tc.apple {
					h, authorization = b.s.AppleWebhook, ""
				} else if tc.authorization != nil {
					authorization = tc.authorization(now)
				}
				if status := b.post(h, tc.body(now), authorization); status != tc.status {
					t.Errorf("the webhook answers %d, want %d", status, tc.status)
				}
				if _, err := b.state(t.Context(), apiv1.Store_STORE_APP_STORE, apple1); err == nil {
					t.Error("the webhook recorded a subscription")
				}
			})
		})
	}
	off := New(config.Billing{}, control.Open(t), nil, nil, nil, logging.New(io.Discard))
	b := &bench{s: off}
	if got := []int{b.post(off.AppleWebhook, nil, ""), b.post(off.GoogleWebhook, nil, "")}; !slices.Equal(got,
		[]int{http.StatusServiceUnavailable, http.StatusServiceUnavailable}) {
		t.Errorf("with the stores off the webhooks answer %v, want 503 each", got)
	}
}
