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
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/sqltx"
)

const (
	apple1 = original
	apple2 = "2000000000000002"
)

// month is the length of the fixtures' paid periods.
const month = 30 * 24 * time.Hour

// appStore and googlePlay are purchases the app hands over.
func appStore(proof string) apiv1server.Purchase {
	return apiv1server.Purchase{Store: apiv1.Store_STORE_APP_STORE, Proof: proof}
}

func googlePlay(token string) apiv1server.Purchase {
	return apiv1server.Purchase{Store: apiv1.Store_STORE_GOOGLE_PLAY, Proof: token}
}

// A purchase pays for its owner's Space: the Space takes its plan and is paid for until its period ends, every
// member's state moves, and the subscription is rechecked when its period ends. Verifying it again changes nothing.
func TestAPurchasePaysForItsOwnersSpaceOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		now := time.Now()
		expires := now.Add(month)
		bought := AppleTransaction(bundle, apple1, product, ana, now.Add(-time.Hour), expires, now)
		stub := httpstub.New(t, appleStatus(AppStoreProduction, apple1, bought, nil, appleActive),
			appleStatus(AppStoreProduction, apple1, bought, nil, appleActive))
		b, err := newBench(t.Context(), func() *sqltx.File { return control.Open(t) }, stub)
		if err != nil {
			t.Fatal(err)
		}
		var states []string
		for range 2 {
			res, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
				SpaceId: family, Purchase: appStore(signed(bought)),
			})
			if err != nil {
				t.Fatal(err)
			}
			got := res.GetSubscription()
			if got.GetPlan() != apiv1.Plan_PLAN_TEAM || got.GetStatus() != apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE ||
				!got.GetAccessUntil().AsTime().Equal(expires) || got.GetSpaceId() != family {
				t.Errorf("VerifyPurchase answers %v; want Team, active until %v, paying for family", got, expires)
			}
			state, err := b.state(t.Context(), apiv1.Store_STORE_APP_STORE, apple1)
			if err != nil {
				t.Fatal(err)
			}
			states = append(states, state)
			time.Sleep(time.Second)
		}
		want := fmt.Sprintf("PLAN_TEAM until %d", expires.UnixMilli())
		for _, user := range []string{ana, ben} {
			if paid, err := b.paid(t.Context(), user, family); err != nil || paid != want {
				t.Errorf("%s sees family %q, %v; want %q", user, paid, err, want)
			}
		}
		if paid, err := b.paid(t.Context(), ana, work); err != nil || paid != "PLAN_PERSONAL unpaid" {
			t.Errorf("ana sees work %q, %v; want it as it was", paid, err)
		}
		bumped := fmt.Sprintf("PLAN_TEAM SUBSCRIPTION_STATUS_ACTIVE until %d said %d space %s %d %d 0", expires.UnixMilli(),
			now.UnixMilli(), family, now.UnixMicro(), now.UnixMicro())
		if !slices.Equal(states, []string{bumped, bumped}) {
			t.Errorf("the purchase, verified twice, leaves %q; want %q twice", states, bumped)
		}
		rechecks, err := b.rechecks(t.Context())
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
	exchanges func(now time.Time) []httpstub.Exchange
	code      connect.Code
	why       error
}

type verifyStep struct {
	space    string
	purchase func(now time.Time) apiv1server.Purchase
}

// verifyCases are each refusal of VerifyPurchase.
var verifyCases = map[string]verifyCase{
	"a member's purchase": {caller: ben, steps: []verifyStep{{family, appleBought(apple1, product, ben, signed)}},
		exchanges: appleAnswers(apple1, product, ben), code: connect.CodePermissionDenied, why: authz.ErrNotOwner},
	"one bought for another person": {steps: []verifyStep{{family, appleBought(apple1, product, ben, signed)}},
		exchanges: appleAnswers(apple1, product, ben), code: connect.CodeInvalidArgument, why: errNotYours},
	"a product the server does not sell": {steps: []verifyStep{{family, appleBought(apple1, "space9.gold", ana, signed)}},
		exchanges: appleAnswers(apple1, "space9.gold", ana), code: connect.CodeInvalidArgument, why: errProduct},
	"a transaction another chain signed": {
		steps: []verifyStep{{family, appleBought(apple1, product, ana, func(p any) string { return mustSign(untrusted, p) })}},
		code:  connect.CodeInvalidArgument, why: ErrChain,
	},
	"a pending Play payment": {steps: []verifyStep{{family, playBought}},
		exchanges: playAnswers(200, "SUBSCRIPTION_STATE_PENDING"), code: connect.CodeFailedPrecondition, why: ErrPending},
	"a token Play does not know": {steps: []verifyStep{{family, playBought}}, exchanges: playAnswers(404, ""),
		code: connect.CodeInvalidArgument, why: errUnknown},
	"Play out of reach": {steps: []verifyStep{{family, playBought}}, exchanges: playAnswers(503, ""),
		code: connect.CodeUnavailable, why: ErrStoreUnavailable},
	"a purchase paying for another Space": {
		steps: []verifyStep{
			{work, appleBought(apple1, product, ana, signed)}, {family, appleBought(apple1, product, ana, signed)},
		},
		exchanges: twice(appleAnswers(apple1, product, ana)), code: connect.CodeFailedPrecondition, why: errOtherSpace,
	},
	"a Space another live purchase pays for": {
		steps: []verifyStep{
			{family, appleBought(apple1, product, ana, signed)}, {family, appleBought(apple2, product, ana, signed)},
		},
		exchanges: func(now time.Time) []httpstub.Exchange {
			return append(appleAnswers(apple1, product, ana)(now), appleAnswers(apple2, product, ana)(now)...)
		},
		code: connect.CodeFailedPrecondition, why: errSpacePaid,
	},
}

// appleBought is a transaction of product bought by user, as sign signs it.
func appleBought(original, product, user string, sign func(any) string) func(time.Time) apiv1server.Purchase {
	return func(now time.Time) apiv1server.Purchase {
		return appStore(sign(AppleTransaction(bundle, original, product, user, now.Add(-time.Hour), now.Add(month), now)))
	}
}

// appleAnswers is the App Store Server API answering for that transaction, active.
func appleAnswers(original, product, user string) func(time.Time) []httpstub.Exchange {
	return func(now time.Time) []httpstub.Exchange {
		bought := AppleTransaction(bundle, original, product, user, now.Add(-time.Hour), now.Add(month), now)
		return []httpstub.Exchange{appleStatus(AppStoreProduction, original, bought, nil, appleActive)}
	}
}

func twice(answers func(time.Time) []httpstub.Exchange) func(time.Time) []httpstub.Exchange {
	return func(now time.Time) []httpstub.Exchange { return append(answers(now), answers(now)...) }
}

func playBought(time.Time) apiv1server.Purchase { return googlePlay(purchaseToken) }

// playAnswers is Google giving an access token, then Play answering the purchase read with status, and in state.
func playAnswers(status int, state string) func(time.Time) []httpstub.Exchange {
	return func(now time.Time) []httpstub.Exchange {
		body := ""
		if status == http.StatusOK {
			body = playBody(state, "team", ana, now.Add(month), nil)
		}
		return []httpstub.Exchange{tokenExchange(now, "ya29.a"), purchaseRead(purchaseToken, status, body)}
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
				var exchanges []httpstub.Exchange
				if tc.exchanges != nil {
					exchanges = tc.exchanges(now)
				}
				b, err := newBench(t.Context(), func() *sqltx.File { return control.Open(t) }, httpstub.New(t, exchanges...))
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
				if paid, err := b.paid(t.Context(), ana, family); err != nil || paid != want {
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
		exchanges := slices.Concat(appleAnswers(apple1, product, ana)(now), playAnswers(200, "SUBSCRIPTION_STATE_ACTIVE")(now),
			appleAnswers(apple2, product, ben)(now))
		b, err := newBench(t.Context(), func() *sqltx.File { return control.Open(t) }, httpstub.New(t, exchanges...))
		if err != nil {
			t.Fatal(err)
		}
		res, err := b.s.Restore(b.ana, apiv1server.RestoreRequest{Purchases: []apiv1server.Purchase{
			appleBought(apple1, product, ana, signed)(now), playBought(now), appleBought(apple2, product, ben, signed)(now),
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
		if paid, err := b.paid(t.Context(), ana, family); err != nil || paid != "PLAN_PERSONAL unpaid" {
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
		b, err := newBench(t.Context(), func() *sqltx.File { return control.Open(t) },
			httpstub.New(t, appleAnswers(apple1, product, ana)(now)...))
		if err == nil {
			err = b.f.Write(t.Context(), func(tx *sql.Tx) error {
				return errors.Join(controldb.New(tx).GrantEntitlement(t.Context(), family),
					controldb.New(tx).GrantEntitlement(t.Context(), work))
			})
		}
		if err == nil {
			_, err = b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
				SpaceId: family, Purchase: appleBought(apple1, product, ana, signed)(now),
			})
		}
		if err != nil {
			t.Fatal(err)
		}
		if paid, err := b.paid(t.Context(), ana, family); err != nil || paid != "PLAN_TEAM endless" {
			t.Errorf("family is %q, %v; want Team, with no end", paid, err)
		}
		time.Sleep(time.Hour)
		before, err := b.versions(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if ended, err := b.s.EndGrants(t.Context()); err != nil || ended != 2 {
			t.Errorf("EndGrants ends %d, %v; want both grants", ended, err)
		}
		fam, ferr := b.paid(t.Context(), ana, family)
		wrk, werr := b.paid(t.Context(), ana, work)
		if want := fmt.Sprintf("PLAN_TEAM until %d", now.Add(month).UnixMilli()); fam != want || wrk != "PLAN_PERSONAL unpaid" ||
			ferr != nil || werr != nil {
			t.Errorf("family is %q, %v, and work %q, %v; want %q and unpaid", fam, ferr, wrk, werr, want)
		}
		if after, err := b.versions(t.Context()); err != nil || after[0] <= before[0] || after[1] <= before[1] ||
			after[2] != before[2] {
			t.Errorf("ending the grants moves the state versions from %v to %v, %v; want ana's and ben's on", before,
				after, err)
		}
		if ended, err := b.s.EndGrants(t.Context()); err != nil || ended != 0 {
			t.Errorf("EndGrants again ends %d, %v; want none", ended, err)
		}
	})
}
