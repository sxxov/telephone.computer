package billing

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"database/sql"
	"encoding/asn1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	billingdb "telephone.computer/server/billing/gen"
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/scheduler"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// recheckCase is a subscription active for an hour, paying for family, and what its store says when the server
// rechecks it once the hour is over: answered by exchanges, made at the start and at the recheck.
type recheckCase struct {
	purchase  func(start time.Time) apiv1server.Purchase
	store     apiv1.Store
	ref       string
	exchanges func(start, later time.Time) []stub.Exchange
	// What the subscription and family are after the recheck, and the rechecks left; until is from the recheck.
	status   apiv1.SubscriptionStatus
	until    time.Duration // from the start
	paid     bool
	rechecks int
}

// makeHourly returns an App Store transaction bought by ana at start, active until an hour later, signed at signedAt.
func makeHourly(start, expires, signedAt time.Time) map[string]any {
	return MakeAppleTransaction(bundle, apple1, product, ana, start.Add(-time.Minute), expires, signedAt)
}

var recheckCases = map[string]recheckCase{
	"the App Store renewed it": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return makeAppStorePurchase(signTrusted(makeHourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []stub.Exchange {
			return []stub.Exchange{
				answerAppleStatus(AppStoreProduction, apple1, makeHourly(start, start.Add(time.Hour), start), nil, appleActive),
				answerAppleStatus(AppStoreProduction, apple1, makeHourly(start, start.Add(time.Hour+month), later), nil, appleActive),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: time.Hour + month, paid: true, rechecks: 1,
	},
	"the App Store let it expire": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return makeAppStorePurchase(signTrusted(makeHourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []stub.Exchange {
			return []stub.Exchange{
				answerAppleStatus(AppStoreProduction, apple1, makeHourly(start, start.Add(time.Hour), start), nil, appleActive),
				answerAppleStatus(AppStoreProduction, apple1, makeHourly(start, start.Add(time.Hour), later), nil, appleExpired),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, until: time.Hour,
	},
	"the App Store knows it no more": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return makeAppStorePurchase(signTrusted(makeHourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []stub.Exchange {
			return []stub.Exchange{
				answerAppleStatus(AppStoreProduction, apple1, makeHourly(start, start.Add(time.Hour), start), nil, appleActive),
				answerAppleUnknown(AppStoreProduction, apple1, 404), answerAppleUnknown(AppStoreSandbox, apple1, 404),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, until: time.Hour,
	},
	"the App Store is out of reach": {
		purchase: func(start time.Time) apiv1server.Purchase {
			return makeAppStorePurchase(signTrusted(makeHourly(start, start.Add(time.Hour), start)))
		},
		store: apiv1.Store_STORE_APP_STORE, ref: apple1,
		exchanges: func(start, later time.Time) []stub.Exchange {
			return []stub.Exchange{
				answerAppleStatus(AppStoreProduction, apple1, makeHourly(start, start.Add(time.Hour), start), nil, appleActive),
				answerAppleUnknown(AppStoreProduction, apple1, 503),
			}
		},
		status: apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, until: time.Hour, rechecks: 1,
	},
	"Play renewed it": {
		purchase: makePlayPurchase, store: apiv1.Store_STORE_GOOGLE_PLAY, ref: purchaseToken,
		exchanges: func(start, later time.Time) []stub.Exchange {
			return []stub.Exchange{
				answerTokenExchange(start, "ya29.a"),
				answerPurchaseRead(purchaseToken, 200, buildPlayBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, start.Add(time.Hour), nil)),
				answerTokenExchange(later, "ya29.b"),
				answerPurchaseRead(purchaseToken, 200, buildPlayBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana,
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
				b, err := newBench(t.Context(), func() *database.File { return control.Open(t) },
					stub.New(t, tc.exchanges(start, later)...))
				if err != nil {
					t.Fatal(err)
				}
				if _, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
					SpaceId: family, Purchase: tc.purchase(start),
				}); err != nil {
					t.Fatal(err)
				}
				time.Sleep(time.Until(later))
				ticker := scheduler.MakeTicker(t, b.f, map[serverv1.DeferredKind]deferred.Handler{
					serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: b.s.Recheck,
				}, logging.New(io.Discard))
				if err := ticker.Tick(t.Context()); err != nil {
					t.Fatal(err)
				}
				got, err := b.describeState(t.Context(), tc.store, tc.ref)
				want := fmt.Sprintf("PLAN_TEAM %s until %d", tc.status, start.Add(tc.until).UnixMilli())
				if err != nil || !strings.HasPrefix(got, want) {
					t.Errorf("after the recheck the subscription is %q, %v; want %q", got, err, want)
				}
				paid, err := b.describePaid(t.Context(), ana, family)
				if err != nil || strings.HasSuffix(paid, " unpaid") == tc.paid {
					t.Errorf("family is %q, %v; want it paid for: %v", paid, err, tc.paid)
				}
				if rechecks, err := b.listRechecks(t.Context()); err != nil || len(rechecks) != tc.rechecks {
					t.Errorf("rechecks %q, %v; want %d", rechecks, err, tc.rechecks)
				}
			})
		})
	}
}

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

// The tests' store fixtures are synthetic: every record is signed by keys the tests generate, never Apple's or
// Google's, and carries the fields Apple and Google document under their names, which the test literals spell out.

// AppleChain is an App Store signing chain the tests make: a root they trust in place of Apple's, an intermediate and
// a leaf, each valid from Since to Until, and the leaf's key, which signs.
type AppleChain struct {
	Root, Intermediate, Leaf *x509.Certificate
	Key                      *ecdsa.PrivateKey
}

// The validity a chain's certificates have unless a test asks for another: the synctest clock starts at 2000-01-01.
var (
	ChainSince = time.Date(1999, 1, 1, 0, 0, 0, 0, time.UTC)
	ChainUntil = time.Date(2040, 1, 1, 0, 0, 0, 0, time.UTC)
)

// NewAppleChain makes a chain valid from since to until, its leaf and intermediate marked as Apple marks its App Store
// signing certificates unless unmarked.
func NewAppleChain(since, until time.Time, unmarked bool) (*AppleChain, error) {
	rootKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	interKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	leafKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	var leafMarks, interMarks []pkix.Extension
	if !unmarked {
		leafMarks = []pkix.Extension{{Id: appleLeafMarker, Value: asn1NullBytes}}
		interMarks = []pkix.Extension{{Id: appleIntermediateMarker, Value: asn1NullBytes}}
	}
	root, err := certify("Test Root CA", since, until, true, nil, &rootKey.PublicKey, nil, rootKey)
	if err != nil {
		return nil, err
	}
	inter, err := certify("Test Intermediate CA", since, until, true, interMarks, &interKey.PublicKey, root, rootKey)
	if err != nil {
		return nil, err
	}
	leaf, err := certify("Test Store Signing", since, until, false, leafMarks, &leafKey.PublicKey, inter, interKey)
	if err != nil {
		return nil, err
	}
	return &AppleChain{Root: root, Intermediate: inter, Leaf: leaf, Key: leafKey}, nil
}

// asn1NullBytes is the DER of ASN.1 NULL, the value Apple's marker extensions hold.
var asn1NullBytes = func() []byte {
	b, err := asn1.Marshal(asn1.NullRawValue)
	if err != nil {
		panic(err)
	}
	return b
}()

// certify signs a certificate for pub as parent, or self-signed when parent is nil.
func certify(name string, since, until time.Time, ca bool, marks []pkix.Extension, pub *ecdsa.PublicKey,
	parent *x509.Certificate, signer *ecdsa.PrivateKey,
) (*x509.Certificate, error) {
	serial, err := rand.Int(rand.Reader, big.NewInt(1<<62))
	if err != nil {
		return nil, err
	}
	tmpl := &x509.Certificate{
		SerialNumber: serial, Subject: pkix.Name{CommonName: name}, NotBefore: since, NotAfter: until,
		BasicConstraintsValid: true, IsCA: ca, ExtraExtensions: marks,
		KeyUsage: x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
	}
	if parent == nil {
		parent = tmpl
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, parent, pub, signer)
	if err != nil {
		return nil, err
	}
	return x509.ParseCertificate(der)
}

// BuildRoots builds a pool of the chain's root alone, which a test's server trusts in place of Apple's.
func (c *AppleChain) BuildRoots() *x509.CertPool {
	pool := x509.NewCertPool()
	pool.AddCert(c.Root)
	return pool
}

// Sign signs payload's JSON as the App Store does: a compact JWS, ES256 with the leaf's key, whose x5c header carries
// the leaf, the intermediate and the root.
func (c *AppleChain) Sign(payload any) (string, error) {
	return c.SignWith(jose.ES256, c.Key, payload)
}

// SignWith signs payload's JSON as alg with key, carrying the chain's x5c header whatever the key.
func (c *AppleChain) SignWith(alg jose.SignatureAlgorithm, key any, payload any) (string, error) {
	x5c := []string{}
	for _, cert := range []*x509.Certificate{c.Leaf, c.Intermediate, c.Root} {
		x5c = append(x5c, base64.StdEncoding.EncodeToString(cert.Raw))
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: alg, Key: key},
		(&jose.SignerOptions{}).WithHeader("x5c", x5c))
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	jws, err := signer.Sign(data)
	if err != nil {
		return "", err
	}
	return jws.CompactSerialize()
}

// MakeAppleTransaction returns a JWSTransactionDecodedPayload of an auto-renewable subscription to product, for bundle,
// bought by the app for user, which Apple signed at signed and which renews at expires; tests change what each case
// needs.
func MakeAppleTransaction(bundle, original, product, user string, purchased, expires, signed time.Time) map[string]any {
	return map[string]any{
		"transactionId": original + "-" + product, "originalTransactionId": original, "bundleId": bundle,
		"productId": product, "type": "Auto-Renewable Subscription", "environment": "Production",
		"appAccountToken": user, "purchaseDate": purchased.UnixMilli(), "expiresDate": expires.UnixMilli(),
		"signedDate": signed.UnixMilli(), "inAppOwnershipType": "PURCHASED",
	}
}

// MakeAppleNotification returns a responseBodyV2DecodedPayload of kind and subtype, with id, signed at signed, carrying
// the signed transaction and renewal records (either may be empty) and Apple's status (0 for none).
func MakeAppleNotification(id, kind, subtype string, signed time.Time, transaction, renewal string, status int) map[string]any {
	data := map[string]any{"environment": "Production"}
	if transaction != "" {
		data["signedTransactionInfo"] = transaction
	}
	if renewal != "" {
		data["signedRenewalInfo"] = renewal
	}
	if status != 0 {
		data["status"] = status
	}
	n := map[string]any{
		"notificationType": kind, "notificationUUID": id, "signedDate": signed.UnixMilli(), "version": "2.0",
		"data": data,
	}
	if subtype != "" {
		n["subtype"] = subtype
	}
	return n
}

// PushBody is a Pub/Sub push of notification, a Real-time Developer Notification, as message id.
func PushBody(id string, notification map[string]any) ([]byte, error) {
	data, err := json.Marshal(notification)
	if err != nil {
		return nil, err
	}
	return json.Marshal(map[string]any{
		"message": map[string]any{
			"data": base64.StdEncoding.EncodeToString(data), "messageId": id, "message_id": id,
			"publishTime": "2030-06-01T12:00:00.000Z",
		},
		"subscription": "projects/telephone-test/subscriptions/play-rtdn",
	})
}

// MakePlayChange returns a developer notification for pkg that the subscription under token changed, as notification
// type kind (4 purchased, 2 renewed, 3 cancelled, 12 revoked, 13 expired, and so on).
func MakePlayChange(pkg, token string, kind int) map[string]any {
	return map[string]any{
		"version": "1.0", "packageName": pkg, "eventTimeMillis": "1906545600000",
		"subscriptionNotification": map[string]any{"version": "1.0", "notificationType": kind, "purchaseToken": token},
	}
}

// MakePlayPurchase returns a SubscriptionPurchaseV2 of base plan base of product, in state, which ends at expires,
// bought by the app for user.
func MakePlayPurchase(state, product, base, user string, expires time.Time) map[string]any {
	return map[string]any{
		"kind": "androidpublisher#subscriptionPurchaseV2", "regionCode": "MY", "subscriptionState": state,
		"latestOrderId": "GPA.0000-0000-0000-00000", "acknowledgementState": "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
		"lineItems": []any{map[string]any{
			"productId": product, "expiryTime": expires.UTC().Format(time.RFC3339Nano),
			"autoRenewingPlan": map[string]any{"autoRenewEnabled": true},
			"offerDetails":     map[string]any{"basePlanId": base},
		}},
		"externalAccountIdentifiers": map[string]any{"obfuscatedExternalAccountId": user},
	}
}

// secretToken is a Play purchase token a scan of control.db's bytes finds.
const secretToken = "token-" + sink.Sentinel

// eraseCase is when ana's account is erased, her Play subscription active until an hour after the start: before its
// recheck, or once the recheck has asked Play, answered by Play's status (0 for no recheck), or while it asks.
type eraseCase struct {
	status   int
	inFlight bool
}

var eraseCases = map[string]eraseCase{
	"before the recheck":                {},
	"while the recheck asks Play":       {status: http.StatusOK, inFlight: true},
	"once Play was out of reach for it": {status: http.StatusServiceUnavailable},
}

// erasing is Play's API as the stub answers it, erasing the account first on the recheck's read of the purchase, the
// second read, when inFlight.
type erasing struct {
	next     http.RoundTripper
	inFlight bool
	reads    atomic.Int32
	erase    func(ctx context.Context) error
}

func (e *erasing) RoundTrip(req *http.Request) (*http.Response, error) {
	if e.inFlight && strings.Contains(req.URL.Path, "/purchases/") && e.reads.Add(1) == 2 {
		if err := e.erase(req.Context()); err != nil {
			return nil, err
		}
	}
	return e.next.RoundTrip(req)
}

// makeErase makes what erases ana's account in b's control.db, whose WAL is wal, as account deletion does: it deletes
// her users row. When claimed, a recheck has claimed her subscription's deferred row, writing it, token and all, to the
// WAL, so it fails t first if the WAL holds none of the token: the positive control for the last scan, which must find
// none.
func makeErase(t *testing.T, b *bench, wal string, claimed bool) func(context.Context) error {
	return func(ctx context.Context) error {
		if _, held, err := sink.FindSentinelInFile(wal); claimed && (err != nil || !held) {
			t.Errorf("before the erasure, the WAL holds none of the token the recheck claimed (%v)", err)
		}
		return b.f.Write(ctx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id = ?", ana)
			return err
		})
	}
}

// Erasing an account takes its Play purchase token out of control.db: its subscription goes, and its recheck with it,
// in the erasure's transaction, so once control.db is checkpointed neither the file nor its WAL holds the token. A
// recheck asking Play while the account goes writes nothing back, and one waiting to ask again goes too.
func TestErasingAnAccountLeavesNoCopyOfItsPurchaseToken(t *testing.T) {
	t.Parallel()
	for name, tc := range eraseCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				later := start.Add(time.Hour + deferred.Interval)
				path := filepath.Join(t.TempDir(), "control.db")
				exchanges := []stub.Exchange{
					answerTokenExchange(start, "ya29.a"),
					answerPurchaseRead(secretToken, 200, buildPlayBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, start.Add(time.Hour), nil)),
				}
				if tc.status != 0 {
					body := ""
					if tc.status == http.StatusOK {
						body = buildPlayBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, start.Add(time.Hour+month), nil)
					}
					exchanges = append(exchanges, answerTokenExchange(later, "ya29.b"), answerPurchaseRead(secretToken, tc.status, body))
				}
				client := &erasing{next: stub.New(t, exchanges...).Transport, inFlight: tc.inFlight}
				b, err := newBench(t.Context(), func() *database.File {
					f, err := store.OpenControl(t.Context(), path)
					if err != nil {
						t.Fatal(err)
					}
					t.Cleanup(func() { _ = f.Close() })
					return f
				}, &http.Client{Transport: client})
				if err != nil {
					t.Fatal(err)
				}
				wal, _ := store.ListSideFiles(path)
				client.erase = makeErase(t, b, wal, tc.status != 0)
				if _, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
					SpaceId: family, Purchase: makeGooglePurchase(secretToken),
				}); err != nil {
					t.Fatal(err)
				}
				if err := b.f.Checkpoint(t.Context()); err != nil {
					t.Fatal(err)
				}
				if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
					t.Fatalf("control.db holds none of the token to begin with (%v)", err)
				}
				if tc.status != 0 {
					time.Sleep(time.Until(later))
					ticker := scheduler.MakeTicker(t, b.f, map[serverv1.DeferredKind]deferred.Handler{
						serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: b.s.Recheck,
					}, logging.New(io.Discard))
					if err := ticker.Tick(t.Context()); err != nil {
						t.Fatal(err)
					}
				}
				if !tc.inFlight {
					if err := client.erase(t.Context()); err != nil {
						t.Fatal(err)
					}
				}
				if err := b.f.Checkpoint(t.Context()); err != nil {
					t.Fatal(err)
				}
				for _, p := range []string{path, wal} {
					if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
						t.Errorf("after the erasure, %s holds the token (%s), %v", filepath.Base(p), form, err)
					}
				}
				if rechecks, err := b.listRechecks(t.Context()); err != nil || len(rechecks) != 0 {
					t.Errorf("rechecks %q, %v; want none", rechecks, err)
				}
			})
		})
	}
}
