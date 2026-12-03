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
	"telephone.computer/server/authz"
	billingdb "telephone.computer/server/billing/gen"
	"telephone.computer/server/config"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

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
	pushAudience = "https://server.test" + GoogleWebhookPath
	pushAccount  = "rtdn-push@telephone-test.iam.gserviceaccount.com"
)

var googleKey = requireKey(rsa.GenerateKey(rand.Reader, 2048))

// Each type go-jose's json encodes when the tests and the stores' clients sign, a JWS header with an x5c chain and JWT
// claims of strings, numbers and booleans, is encoded once at init, outside every synctest bubble. Its encoder cache
// builds an entry behind a sync.WaitGroup, as encoding/json did before Go moved it to sync.OnceValue: a first build
// inside a bubble ties that WaitGroup to the bubble, and a parallel test that meets the half-built entry from outside
// it, or from another bubble, crashes the test binary.
var _ = signTrusted(map[string]any{}) + signPushToken(time.Unix(0, 0), pushAudience)

// stores turns both stores on, with the tests' keys, selling Team and Company on the App Store and Personal and Team
// on Play.
var stores = config.StoreBilling{
	AppStore: config.AppStore{BundleID: bundle, KeyID: keyID, IssuerID: issuerID, Key: encodeSecretPEM(appStoreKey)},
	Play: config.PlayStore{
		PackageName: packageName, Account: config.ServiceAccount{Email: account, Key: encodeSecretPEM(playKey)},
		PushAudience: pushAudience,
		PushAccount:  pushAccount,
	},
	Products: config.StoreProducts{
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
	f        *database.File
	s        *Service
	ana, ben context.Context // calls as each
}

// newBench makes a bench in the bubble or test whose ctx it is, opening control.db through open.
func newBench(ctx context.Context, open func() *database.File, client *http.Client) (*bench, error) {
	b := &bench{f: open()}
	logger := logging.New(io.Discard)
	tokens := oidc.New(config.Identity{}, time.Time{}, client, logger)
	b.s = New(stores, b.f, tokens, trusted.BuildRoots(), client, logger)
	calls := map[string]*context.Context{ana: &b.ana, ben: &b.ben, eve: new(context.Context)}
	for _, user := range []string{ana, ben, eve} {
		token, _, err := disk.SignIn(ctx, b.f, user, apiv1.Provider_PROVIDER_APPLE)
		if err == nil {
			*calls[user], err = endpoint.Admit(ctx, b.f, apiv1connect.BillingServiceVerifyPurchaseProcedure, token)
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
			if err := handler.AddMember(ctx, tx, m.space, m.user, m.role, int64(i)); err != nil {
				return err
			}
		}
		return nil
	})
}

// describePaid returns what user sees of space, as a line a test compares: its plan, and until when it is paid for in
// Unix milliseconds, "unpaid" while it is not, or "endless" for a grant with no end.
func (b *bench) describePaid(ctx context.Context, user, space string) (string, error) {
	out := "no such Space"
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		view, err := authz.ReadSpaces(ctx, tx, user)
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

// describeState describes a subscription's row, and the state versions of ana, ben and eve, as a line a test compares.
func (b *bench) describeState(ctx context.Context, store apiv1.Store, ref string) (string, error) {
	var out strings.Builder
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		row, err := billingdb.New(tx).ReadStoreSubscription(ctx, billingdb.ReadStoreSubscriptionParams{Store: store, Ref: ref})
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
	versions, err := b.readVersions(ctx)
	fmt.Fprintf(&out, " %d %d %d", versions[0], versions[1], versions[2])
	return out.String(), err
}

// readVersions reads the state versions of ana, ben and eve, 0 for none.
func (b *bench) readVersions(ctx context.Context) ([3]int64, error) {
	var out [3]int64
	err := b.f.Read(ctx, func(tx *sql.Tx) error {
		for i, user := range []string{ana, ben, eve} {
			v, err := controldb.New(tx).ReadStateVersion(ctx, user)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			out[i] = v
		}
		return nil
	})
	return out, err
}

// listRechecks lists the rechecks control.db holds, each as its key and when it is due, in Unix milliseconds.
func (b *bench) listRechecks(ctx context.Context) ([]string, error) {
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
// the status it answers. h serves it as the server's routes do, through api.Mux.RouteWithBody with WebhookBytesMax.
func (b *bench) post(h http.HandlerFunc, body []byte, authorization string) int {
	mux := api.NewMux(logging.New(io.Discard), nil)
	mux.RouteWithBody(webhookRoute, WebhookBytesMax, h)
	req := httptest.NewRequest(http.MethodPost, "https://server.test/webhooks", strings.NewReader(string(body)))
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	return w.Code
}

// signTrusted signs payload as a record of the App Store, with the tests' trusted chain.
func signTrusted(payload any) string { return signPayload(trusted, payload) }

// buildAppleBody returns the body Apple posts for a notification of kind and subtype, id, signed at at, carrying
// transaction and renewal as Apple signs them, and Apple's status (0 for none).
func buildAppleBody(id, kind, subtype string, at time.Time, transaction, renewal map[string]any, status int) []byte {
	var t, r string
	if transaction != nil {
		t = signTrusted(transaction)
	}
	if renewal != nil {
		r = signTrusted(renewal)
	}
	return encodeJSON(map[string]any{
		"signedPayload": signTrusted(MakeAppleNotification(id, kind, subtype, at, t, r, status)),
	})
}

// answerAppleStatus returns the App Store Server API answering for original with transaction, renewal and status as
// Apple signs them, from host.
func answerAppleStatus(host, original string, transaction, renewal map[string]any, status int) stub.Exchange {
	last := map[string]any{"originalTransactionId": original, "status": status, "signedTransactionInfo": signTrusted(transaction)}
	if renewal != nil {
		last["signedRenewalInfo"] = signTrusted(renewal)
	}
	return stub.Exchange{
		Request: stub.Request{Method: http.MethodGet, URL: host + "/inApps/v1/subscriptions/" + original},
		Response: stub.Response{Status: 200, Body: encodeJSON(map[string]any{
			"environment": "Production", "bundleId": bundle,
			"data": []any{map[string]any{"subscriptionGroupIdentifier": "21000001", "lastTransactions": []any{last}}},
		})},
	}
}

// answerAppleUnknown returns the App Store Server API answering status for original, from host.
func answerAppleUnknown(host, original string, status int) stub.Exchange {
	return stub.Exchange{
		Request:  stub.Request{Method: http.MethodGet, URL: host + "/inApps/v1/subscriptions/" + original},
		Response: stub.Response{Status: status},
	}
}

// serveGoogleKeys returns Google serving the key its push tokens are signed with.
func serveGoogleKeys() stub.Exchange {
	set := jose.JSONWebKeySet{Keys: []jose.JSONWebKey{
		{Key: &googleKey.PublicKey, KeyID: "g1", Algorithm: "RS256", Use: "sig"},
	}}
	return stub.Exchange{
		Request:  stub.Request{Method: http.MethodGet, URL: oidc.GoogleKeys},
		Response: stub.Response{Status: 200, Body: encodeJSON(set)},
	}
}

// signPushToken signs the Authorization header Pub/Sub sends a push with at now, for audience.
func signPushToken(now time.Time, audience string) string {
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

// buildPlayBody returns a Play purchase read's answer: MakePlayPurchase, with fields changed by change.
func buildPlayBody(state, base, user string, expires time.Time, change map[string]any) string {
	p := MakePlayPurchase(state, "space1", base, user, expires)
	for k, v := range change {
		p[k] = v
	}
	return string(encodeJSON(p))
}
