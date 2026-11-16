package billing

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/api"
	"telephone.computer/server/api/apitest"
	"telephone.computer/server/authz"
	"telephone.computer/server/authz/authztest"
	billingdb "telephone.computer/server/billing/gen"
	"telephone.computer/server/config"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/storetest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// The tests' people and Spaces: ana, the payer the fixtures name, owns family and work; ben is a member of family; eve
// signed in and is in no Space.
const (
	ana    = payer
	ben    = "6a1f3e2b-0c4d-4e5f-8a9b-1c2d3e4f5a6b"
	eve    = "7b2a4f3c-1d5e-4f60-9bac-2d3e4f5a6b7c"
	family = "00000000-0000-4000-8000-0000000000f1"
	work   = "00000000-0000-4000-8000-0000000000f2"
)

// The Play push subscription's audience and account, and the key Google signs its push tokens with.
const (
	pushAudience = "https://server.test" + GooglePath
	pushAccount  = "rtdn-push@telephone-test.iam.gserviceaccount.com"
)

var googleKey = mustKey(rsa.GenerateKey(rand.Reader, 2048))

// Each type go-jose's json encodes when the tests and the stores' clients sign, a JWS header with an x5c chain and JWT
// claims of strings, numbers and booleans, is encoded once at init, outside every synctest bubble. Its encoder cache
// builds an entry behind a sync.WaitGroup, as encoding/json did before Go moved it to sync.OnceValue: a first build
// inside a bubble ties that WaitGroup to the bubble, and a parallel test that meets the half-built entry from outside
// it, or from another bubble, crashes the test binary.
var _ = signed(map[string]any{}) + pushToken(time.Unix(0, 0), pushAudience)

// stores turns both stores on, with the tests' keys, selling Team and Company on the App Store and Personal and Team
// on Play.
var stores = config.Billing{
	AppStore: config.AppStore{BundleID: bundle, KeyID: keyID, IssuerID: issuerID, Key: secretPEM(appStoreKey)},
	Play: config.Play{
		PackageName: packageName, Account: config.ServiceAccount{Email: account, Key: secretPEM(playKey)},
		PushAudience: pushAudience,
		PushAccount:  pushAccount,
	},
	Products: config.Products{
		AppStore: map[string]apiv1.Plan{product: apiv1.Plan_PLAN_TEAM, "space1.company": apiv1.Plan_PLAN_COMPANY},
		Play: map[string]map[string]apiv1.Plan{
			"space1": {"personal": apiv1.Plan_PLAN_PERSONAL, "team": apiv1.Plan_PLAN_TEAM},
		},
	},
}

// bench is a server with both stores on over a fresh control.db, whose stores' APIs and Google's keys are answered by
// the exchanges it was made with: ana owns family and work, both on the Personal plan and paid for by nothing; ben is a
// member of family.
type bench struct {
	f        *sqltx.File
	s        *Service
	ana, ben context.Context // calls as each
}

// newBench makes a bench in the bubble or test whose ctx it is, opening control.db through open.
func newBench(ctx context.Context, open func() *sqltx.File, client *http.Client) (*bench, error) {
	b := &bench{f: open()}
	logger := logging.New(io.Discard)
	tokens := idtoken.New(config.Identity{}, time.Time{}, client, logger)
	b.s = New(stores, b.f, tokens, trusted.Roots(), client, logger)
	calls := map[string]*context.Context{ana: &b.ana, ben: &b.ben, eve: new(context.Context)}
	for _, user := range []string{ana, ben, eve} {
		token, _, err := storetest.SignedIn(ctx, b.f, user, apiv1.Provider_PROVIDER_APPLE)
		if err == nil {
			*calls[user], err = apitest.Admitted(ctx, b.f, apiv1connect.BillingServiceVerifyPurchaseProcedure, token)
		}
		if err != nil {
			return nil, err
		}
	}
	return b, b.f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for i, m := range []struct {
			space, user string
			role        apiv1.Role
		}{
			{family, ana, apiv1.Role_ROLE_OWNER}, {work, ana, apiv1.Role_ROLE_OWNER}, {family, ben, apiv1.Role_ROLE_MEMBER},
		} {
			if i < 2 {
				if err := q.AddSpace(ctx, controldb.AddSpaceParams{
					ID: m.space, Name: m.space, Plan: apiv1.Plan_PLAN_PERSONAL, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE,
					CreatedAt: int64(i),
				}); err != nil {
					return err
				}
			}
			if err := authztest.Member(ctx, tx, m.space, m.user, m.role, int64(i)); err != nil {
				return err
			}
		}
		return nil
	})
}

// paid is what user sees of space, as a line a test compares: its plan, and until when it is paid for in Unix
// milliseconds, "unpaid" while it is not, or "endless" for a grant with no end.
func (b *bench) paid(ctx context.Context, user, space string) (string, error) {
	out := "no such Space"
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		view, err := authz.Spaces(ctx, tx, user)
		for _, s := range view.Spaces {
			if s.GetId() != space {
				continue
			}
			switch e := s.GetEntitlement(); {
			case e == nil:
				out = s.GetPlan().String() + " unpaid"
			case e.GetUntil() == nil:
				out = s.GetPlan().String() + " endless"
			default:
				out = fmt.Sprintf("%s until %d", s.GetPlan(), e.GetUntil().AsTime().UnixMilli())
			}
		}
		return err
	})
	return out, err
}

// state is a subscription's row, and the state versions of ana, ben and eve, as a line a test compares.
func (b *bench) state(ctx context.Context, store apiv1.Store, ref string) (string, error) {
	var out strings.Builder
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		row, err := billingdb.New(tx).StoreSubscription(ctx, billingdb.StoreSubscriptionParams{Store: store, Ref: ref})
		if err != nil {
			return err
		}
		fmt.Fprintf(&out, "%s %s until %d said %d space %s", row.Plan, row.Status, row.AccessUntil, row.SaidAt,
			row.SpaceID.String)
		return nil
	})
	if err != nil {
		return "", err
	}
	versions, err := b.versions(ctx)
	fmt.Fprintf(&out, " %d %d %d", versions[0], versions[1], versions[2])
	return out.String(), err
}

// versions are the state versions of ana, ben and eve, 0 for none.
func (b *bench) versions(ctx context.Context) ([3]int64, error) {
	var out [3]int64
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		for i, user := range []string{ana, ben, eve} {
			v, err := controldb.New(tx).StateVersion(ctx, user)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			out[i] = v
		}
		return nil
	})
	return out, err
}

// rechecks are the rechecks control.db holds, each as its key and when it is due, in Unix milliseconds.
func (b *bench) rechecks(ctx context.Context) ([]string, error) {
	var out []string
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SELECT key, due_at FROM deferred WHERE kind = ? ORDER BY key",
			serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK)
		if err != nil {
			return err
		}
		for rows.Next() {
			var key string
			var due int64
			if err := rows.Scan(&key, &due); err != nil {
				return errors.Join(err, rows.Close())
			}
			out = append(out, fmt.Sprintf("%s at %d", key, due))
		}
		return errors.Join(rows.Err(), rows.Close())
	})
	return out, err
}

// webhookRoute is the route post serves a webhook at.
const webhookRoute logging.Name = "POST /webhooks"

// post sends body to a webhook of the bench's server as a store would, with authorization unless empty, and returns
// the status it answers. h serves it as the server's routes do, through api.Mux.Route with WebhookBytesMax.
func (b *bench) post(h http.HandlerFunc, body []byte, authorization string) int {
	mux := api.NewMux(logging.New(io.Discard), nil)
	mux.Route(webhookRoute, WebhookBytesMax, h)
	req := httptest.NewRequest(http.MethodPost, "https://server.test/webhooks", strings.NewReader(string(body)))
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	return w.Code
}

// signed is a signed record of the App Store, of payload, which the tests' trusted chain signs.
func signed(payload any) string { return mustSign(trusted, payload) }

// appleBody is the body Apple posts for a notification of kind and subtype, id, signed at at, carrying transaction
// and renewal as Apple signs them, and Apple's status (0 for none).
func appleBody(id, kind, subtype string, at time.Time, transaction, renewal map[string]any, status int) []byte {
	var t, r string
	if transaction != nil {
		t = signed(transaction)
	}
	if renewal != nil {
		r = signed(renewal)
	}
	return mustJSON(map[string]any{
		"signedPayload": signed(AppleNotification(id, kind, subtype, at, t, r, status)),
	})
}

// appleStatus is the App Store Server API answering for original with transaction, renewal and status as Apple signs
// them, from host.
func appleStatus(host, original string, transaction, renewal map[string]any, status int) httpstub.Exchange {
	last := map[string]any{"originalTransactionId": original, "status": status, "signedTransactionInfo": signed(transaction)}
	if renewal != nil {
		last["signedRenewalInfo"] = signed(renewal)
	}
	return httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodGet, URL: host + "/inApps/v1/subscriptions/" + original},
		Response: httpstub.Response{Status: 200, Body: mustJSON(map[string]any{
			"environment": "Production", "bundleId": bundle,
			"data": []any{map[string]any{"subscriptionGroupIdentifier": "21000001", "lastTransactions": []any{last}}},
		})},
	}
}

// appleUnknown is the App Store Server API answering status for original, from host.
func appleUnknown(host, original string, status int) httpstub.Exchange {
	return httpstub.Exchange{
		Request:  httpstub.Request{Method: http.MethodGet, URL: host + "/inApps/v1/subscriptions/" + original},
		Response: httpstub.Response{Status: status},
	}
}

// googleKeys is Google publishing the key its push tokens are signed with.
func googleKeys() httpstub.Exchange {
	set := jose.JSONWebKeySet{Keys: []jose.JSONWebKey{
		{Key: &googleKey.PublicKey, KeyID: "g1", Algorithm: "RS256", Use: "sig"},
	}}
	return httpstub.Exchange{
		Request:  httpstub.Request{Method: http.MethodGet, URL: idtoken.GoogleKeys},
		Response: httpstub.Response{Status: 200, Body: mustJSON(set)},
	}
}

// pushToken is the Authorization header Pub/Sub sends a push with at now, for audience.
func pushToken(now time.Time, audience string) string {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: googleKey},
		(&jose.SignerOptions{}).WithType("JWT").WithHeader("kid", "g1"))
	if err != nil {
		panic(err)
	}
	token, err := jwt.Signed(signer).Claims(map[string]any{
		"iss": "https://accounts.google.com", "aud": audience, "email": pushAccount, "email_verified": true,
		"sub": "1078456321", "iat": now.Unix(), "exp": now.Add(time.Hour).Unix(),
	}).Serialize()
	if err != nil {
		panic(err)
	}
	return "Bearer " + token
}

// playBody is a Play purchase read's answer: PlayPurchase, with fields changed by change.
func playBody(state, base, user string, expires time.Time, change map[string]any) string {
	p := PlayPurchase(state, "space1", base, user, expires)
	for k, v := range change {
		p[k] = v
	}
	return string(mustJSON(p))
}
