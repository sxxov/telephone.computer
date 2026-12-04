package billing

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/harness/appstore"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
)

const (
	apple1 = original
	apple2 = "2000000000000002"
)

// month is the length of the fixtures' paid periods.
const month = 30 * 24 * time.Hour

// makeAppStorePurchase and makeGooglePurchase make the purchases the app hands over.
func makeAppStorePurchase(proof string) apiv1server.Purchase {
	return apiv1server.Purchase{Store: apiv1.Store_STORE_APP_STORE, Proof: proof}
}

func makeGooglePurchase(token string) apiv1server.Purchase {
	return apiv1server.Purchase{Store: apiv1.Store_STORE_GOOGLE_PLAY, Proof: token}
}

// A purchase pays for its owner's Space: the Space takes its plan and is paid for until its period ends, every
// member's state moves, and the subscription is rechecked when its period ends. Verifying it again changes nothing.
func TestAPurchasePaysForItsOwnersSpaceOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		now := time.Now()
		expires := now.Add(month)
		bought := MakeAppleTransaction(bundle, apple1, product, ana, now.Add(-time.Hour), expires, now)
		stubbed := stub.New(t, appstore.AnswerSignedStatus(AppStoreProduction, bundle, apple1, appleActive, signTrusted(bought)),
			appstore.AnswerSignedStatus(AppStoreProduction, bundle, apple1, appleActive, signTrusted(bought)))
		b, err := newBench(t.Context(), func() *database.File { return control.Open(t) }, stubbed)
		if err != nil {
			t.Fatal(err)
		}
		var states []string
		for range 2 {
			res, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
				SpaceId: family, Purchase: makeAppStorePurchase(signTrusted(bought)),
			})
			if err != nil {
				t.Fatal(err)
			}
			got := res.GetSubscription()
			if got.GetPlan() != apiv1.Plan_PLAN_TEAM || got.GetStatus() != apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE ||
				!got.GetAccessUntil().AsTime().Equal(expires) || got.GetSpaceId() != family {
				t.Errorf("VerifyPurchase answers %v; want Team, active until %v, paying for family", got, expires)
			}
			state, err := b.describeState(t.Context(), apiv1.Store_STORE_APP_STORE, apple1)
			if err != nil {
				t.Fatal(err)
			}
			states = append(states, state)
			time.Sleep(time.Second)
		}
		want := fmt.Sprintf("PLAN_TEAM until %d", expires.UnixMilli())
		for _, user := range []string{ana, ben} {
			if paid, err := b.describePaid(t.Context(), user, family); err != nil || paid != want {
				t.Errorf("%s sees family %q, %v; want %q", user, paid, err, want)
			}
		}
		if paid, err := b.describePaid(t.Context(), ana, work); err != nil || paid != "PLAN_PERSONAL unpaid" {
			t.Errorf("ana sees work %q, %v; want it as it was", paid, err)
		}
		bumped := fmt.Sprintf("PLAN_TEAM SUBSCRIPTION_STATUS_ACTIVE until %d said %d space %s %d %d 0", expires.UnixMilli(),
			now.UnixMilli(), family, now.UnixMicro(), now.UnixMicro())
		if !slices.Equal(states, []string{bumped, bumped}) {
			t.Errorf("the purchase, verified twice, leaves %q; want %q twice", states, bumped)
		}
		rechecks, err := b.listRechecks(t.Context())
		want = fmt.Sprintf("app_store/%s at %d", apple1, expires.UnixMilli())
		if err != nil || !slices.Equal(rechecks, []string{want}) {
			t.Errorf("rechecks %q, %v; want %q", rechecks, err, want)
		}
	})
}

// verifyCase is the purchases a caller verifies for Spaces, each but the last admitted, with the stores' APIs answered
// by exchanges, and the code and reason the last is refused with.
type verifyCase struct {
	caller    string
	steps     []verifyStep
	exchanges func(now time.Time) []stub.Exchange
	code      connect.Code
	why       error
}

type verifyStep struct {
	space    string
	purchase func(now time.Time) apiv1server.Purchase
}

// verifyCases are each refusal of VerifyPurchase.
var verifyCases = map[string]verifyCase{
	"a member's purchase": {caller: ben, steps: []verifyStep{{family, signApplePurchase(apple1, product, ben, signTrusted)}},
		exchanges: answerAppleSubscription(apple1, product, ben), code: connect.CodePermissionDenied, why: authz.ErrNotOwner},
	"one bought for another person": {steps: []verifyStep{{family, signApplePurchase(apple1, product, ben, signTrusted)}},
		exchanges: answerAppleSubscription(apple1, product, ben), code: connect.CodeInvalidArgument, why: errNotYours},
	"a product the server does not sell": {steps: []verifyStep{{family, signApplePurchase(apple1, "space9.gold", ana, signTrusted)}},
		exchanges: answerAppleSubscription(apple1, "space9.gold", ana), code: connect.CodeInvalidArgument, why: errProduct},
	"a transaction another chain signed": {
		steps: []verifyStep{{family, signApplePurchase(apple1, product, ana, func(p any) string { return signPayload(untrusted, p) })}},
		code:  connect.CodeInvalidArgument, why: ErrChain,
	},
	"a pending Play payment": {steps: []verifyStep{{family, makePlayPurchase}},
		exchanges: answerPlaySubscription(200, "SUBSCRIPTION_STATE_PENDING"), code: connect.CodeFailedPrecondition, why: ErrPending},
	"a token Play does not know": {steps: []verifyStep{{family, makePlayPurchase}}, exchanges: answerPlaySubscription(404, ""),
		code: connect.CodeInvalidArgument, why: errUnknown},
	"Play out of reach": {steps: []verifyStep{{family, makePlayPurchase}}, exchanges: answerPlaySubscription(503, ""),
		code: connect.CodeUnavailable, why: ErrStoreUnavailable},
	"a purchase paying for another Space": {
		steps: []verifyStep{
			{work, signApplePurchase(apple1, product, ana, signTrusted)}, {family, signApplePurchase(apple1, product, ana, signTrusted)},
		},
		exchanges: answerTwice(answerAppleSubscription(apple1, product, ana)), code: connect.CodeFailedPrecondition, why: errOtherSpace,
	},
	"a Space another live purchase pays for": {
		steps: []verifyStep{
			{family, signApplePurchase(apple1, product, ana, signTrusted)}, {family, signApplePurchase(apple2, product, ana, signTrusted)},
		},
		exchanges: func(now time.Time) []stub.Exchange {
			return append(answerAppleSubscription(apple1, product, ana)(now), answerAppleSubscription(apple2, product, ana)(now)...)
		},
		code: connect.CodeFailedPrecondition, why: errSpacePaid,
	},
}

// signApplePurchase returns a transaction of product bought by user, as sign signs it.
func signApplePurchase(original, product, user string, sign func(any) string) func(time.Time) apiv1server.Purchase {
	return func(now time.Time) apiv1server.Purchase {
		return makeAppStorePurchase(sign(MakeAppleTransaction(bundle, original, product, user, now.Add(-time.Hour), now.Add(month), now)))
	}
}

func answerAppleSubscription(original, product, user string) func(time.Time) []stub.Exchange {
	return func(now time.Time) []stub.Exchange {
		bought := MakeAppleTransaction(bundle, original, product, user, now.Add(-time.Hour), now.Add(month), now)
		return []stub.Exchange{appstore.AnswerSignedStatus(AppStoreProduction, bundle, original, appleActive, signTrusted(bought))}
	}
}

func answerTwice(answers func(time.Time) []stub.Exchange) func(time.Time) []stub.Exchange {
	return func(now time.Time) []stub.Exchange { return append(answers(now), answers(now)...) }
}

func makePlayPurchase(time.Time) apiv1server.Purchase { return makeGooglePurchase(purchaseToken) }

func answerPlaySubscription(status int, state string) func(time.Time) []stub.Exchange {
	return func(now time.Time) []stub.Exchange {
		body := ""
		if status == http.StatusOK {
			body = buildPlayBody(state, "team", ana, now.Add(month), nil)
		}
		return []stub.Exchange{playStore.AnswerAccess(now, "ya29.a"), playStore.AnswerPurchase(purchaseToken, status, body)}
	}
}

// Each purchase that cannot pay for the Space is refused with the code and reason its rule names, quoting nothing a
// store or the network said, and the Space stays as it was.
func TestAPurchaseThatCannotPayForTheSpaceIsRefused(t *testing.T) {
	t.Parallel()
	for name, tc := range verifyCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				now := time.Now()
				var exchanges []stub.Exchange
				if tc.exchanges != nil {
					exchanges = tc.exchanges(now)
				}
				b, err := newBench(t.Context(), func() *database.File { return control.Open(t) }, stub.New(t, exchanges...))
				if err != nil {
					t.Fatal(err)
				}
				caller := map[string]bool{ben: true}[tc.caller]
				for i, step := range tc.steps {
					ctx := b.ana
					if caller {
						ctx = b.ben
					}
					_, err := b.s.VerifyPurchase(ctx, apiv1server.VerifyPurchaseRequest{
						SpaceId: step.space, Purchase: step.purchase(now),
					})
					if i < len(tc.steps)-1 {
						if err != nil {
							t.Fatalf("step %d: %v", i, err)
						}
						continue
					}
					if want := connect.NewError(tc.code, tc.why); connect.CodeOf(err) != tc.code || !errors.Is(err, tc.why) ||
						err.Error() != want.Error() {
						t.Fatalf("VerifyPurchase = %v; want %v, and nothing a store or the network said", err, want)
					}
				}
				want := "PLAN_PERSONAL unpaid"
				if len(tc.steps) > 1 && tc.steps[0].space == family {
					want = fmt.Sprintf("PLAN_TEAM until %d", now.Add(month).UnixMilli())
				}
				if paid, err := b.describePaid(t.Context(), ana, family); err != nil || paid != want {
					t.Errorf("family is %q, %v; want %q", paid, err, want)
				}
			})
		})
	}
}

// Restore records what the stores say of the caller's purchases and answers them, in order, linking none to a Space;
// a purchase made for someone else is left out.
func TestRestoreAnswersTheCallersPurchasesAndLinksNone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		now := time.Now()
		exchanges := slices.Concat(answerAppleSubscription(apple1, product, ana)(now), answerPlaySubscription(200, "SUBSCRIPTION_STATE_ACTIVE")(now),
			answerAppleSubscription(apple2, product, ben)(now))
		b, err := newBench(t.Context(), func() *database.File { return control.Open(t) }, stub.New(t, exchanges...))
		if err != nil {
			t.Fatal(err)
		}
		res, err := b.s.Restore(b.ana, apiv1server.RestoreRequest{Purchases: []apiv1server.Purchase{
			signApplePurchase(apple1, product, ana, signTrusted)(now), makePlayPurchase(now), signApplePurchase(apple2, product, ben, signTrusted)(now),
		}})
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, s := range res.GetSubscriptions() {
			got = append(got, fmt.Sprintf("%s %s %s %q", s.GetStore(), s.GetPlan(), s.GetStatus(), s.GetSpaceId()))
		}
		want := []string{
			`STORE_APP_STORE PLAN_TEAM SUBSCRIPTION_STATUS_ACTIVE ""`,
			`STORE_GOOGLE_PLAY PLAN_TEAM SUBSCRIPTION_STATUS_ACTIVE ""`,
		}
		if !slices.Equal(got, want) {
			t.Errorf("Restore answers %q; want %q", got, want)
		}
		if paid, err := b.describePaid(t.Context(), ana, family); err != nil || paid != "PLAN_PERSONAL unpaid" {
			t.Errorf("family is %q, %v; want it unpaid still", paid, err)
		}
	})
}

// A Space a grant with no end pays for, as the payment bypass gives, keeps it when a purchase pays for it too, and
// takes the purchase's plan. Once the grants end, with the bypass off, each Space is paid for as its subscriptions say:
// family until its purchase's end, work not at all, and every member's state version moves.
func TestAGrantWithNoEndPaysForItsSpaceUntilTheGrantsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		now := time.Now()
		b, err := newBench(t.Context(), func() *database.File { return control.Open(t) },
			stub.New(t, answerAppleSubscription(apple1, product, ana)(now)...))
		if err == nil {
			err = b.f.Write(t.Context(), func(tx *sql.Tx) error {
				return errors.Join(controldb.New(tx).GrantEntitlement(t.Context(), family),
					controldb.New(tx).GrantEntitlement(t.Context(), work))
			})
		}
		if err == nil {
			_, err = b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
				SpaceId: family, Purchase: signApplePurchase(apple1, product, ana, signTrusted)(now),
			})
		}
		if err != nil {
			t.Fatal(err)
		}
		if paid, err := b.describePaid(t.Context(), ana, family); err != nil || paid != "PLAN_TEAM endless" {
			t.Errorf("family is %q, %v; want Team, with no end", paid, err)
		}
		time.Sleep(time.Hour)
		before, err := b.readVersions(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if ended, err := b.s.EndGrants(t.Context()); err != nil || ended != 2 {
			t.Errorf("EndGrants ends %d, %v; want both grants", ended, err)
		}
		fam, ferr := b.describePaid(t.Context(), ana, family)
		wrk, werr := b.describePaid(t.Context(), ana, work)
		if want := fmt.Sprintf("PLAN_TEAM until %d", now.Add(month).UnixMilli()); fam != want || wrk != "PLAN_PERSONAL unpaid" ||
			ferr != nil || werr != nil {
			t.Errorf("family is %q, %v, and work %q, %v; want %q and unpaid", fam, ferr, wrk, werr, want)
		}
		if after, err := b.readVersions(t.Context()); err != nil || after[0] <= before[0] || after[1] <= before[1] ||
			after[2] != before[2] {
			t.Errorf("ending the grants moves the state versions from %v to %v, %v; want ana's and ben's on", before,
				after, err)
		}
		if ended, err := b.s.EndGrants(t.Context()); err != nil || ended != 0 {
			t.Errorf("EndGrants again ends %d, %v; want none", ended, err)
		}
	})
}
