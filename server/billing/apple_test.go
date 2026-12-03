package billing

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

const (
	bundle   = "computer.telephone.test"
	original = "2000000000000001"
	product  = "space1.team"
	payer    = "0b6f2d3c-6f59-4f0e-9a43-9c1b7f3a2e10"
)

// now is when the cases run; the subscription renews a week later.
var (
	now     = time.Date(2030, 6, 1, 12, 0, 0, 0, time.UTC)
	bought  = now.Add(-23 * 24 * time.Hour)
	renews  = now.Add(7 * 24 * time.Hour)
	expired = now.Add(-24 * time.Hour)
)

func makeChain(since, until time.Time, unmarked bool) *AppleChain {
	c, err := NewAppleChain(since, until, unmarked)
	if err != nil {
		panic(err)
	}
	return c
}

// trusted signs as the App Store does in the cases; untrusted's root is not the server's.
var trusted, untrusted = makeChain(ChainSince, ChainUntil, false), makeChain(ChainSince, ChainUntil, false)

func signPayload(c *AppleChain, payload any) string {
	token, err := c.Sign(payload)
	if err != nil {
		panic(err)
	}
	return token
}

func newAppleVerifier() appleVerifier {
	return appleVerifier{bundleID: bundle, roots: trusted.BuildRoots()}
}

// The server trusts Apple Root CA - G3 alone, byte for byte as Apple publishes it.
func TestAppleRootIsAppleRootCAG3(t *testing.T) {
	t.Parallel()
	block, _ := pem.Decode([]byte(appleRootG3))
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(cert.Raw)
	got := strings.ToUpper(strings.ReplaceAll(fmt.Sprintf("% x", sum), " ", ":"))
	want := "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79"
	if got != want || cert.Subject.CommonName != "Apple Root CA - G3" {
		t.Errorf("the root is %s (%s), want Apple Root CA - G3, %s", cert.Subject.CommonName, got, want)
	}
	if !LoadAppleRoots().Equal(func() *x509.CertPool { p := x509.NewCertPool(); p.AddCert(cert); return p }()) {
		t.Error("AppleRoots holds more or other than Apple Root CA - G3")
	}
}

// A record passes only when Apple's chain, as of when it was signed, and its signature both hold.
func TestAppleRecordsPassOnlyWithTheAppStoresChainAndSignature(t *testing.T) {
	t.Parallel()
	tx := MakeAppleTransaction(bundle, original, product, payer, bought, renews, now)
	forged, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	// A chain whose certificates expired before now still proves a record signed while they were valid.
	lapsed := makeChain(ChainSince, now.Add(-time.Hour), false)
	signedThen := MakeAppleTransaction(bundle, original, product, payer, bought, renews, now.Add(-2*time.Hour))
	sign := func(c *AppleChain, alg jose.SignatureAlgorithm, key any, payload any) string {
		token, err := c.SignWith(alg, key, payload)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	ahead := MakeAppleTransaction(bundle, original, product, payer, bought, renews, now.Add(skew+time.Second))
	unmarked := makeChain(ChainSince, ChainUntil, true)
	key := []byte(strings.Repeat("k", 32))
	for name, c := range map[string]struct {
		// root is the chain whose root the server trusts.
		root  *AppleChain
		token string
		want  error
	}{
		"signed by the App Store":                   {trusted, signPayload(trusted, tx), nil},
		"signed while a since-expired chain held":   {lapsed, signPayload(lapsed, signedThen), nil},
		"signed once the chain had expired":         {lapsed, signPayload(lapsed, tx), ErrChain},
		"a chain ending at another root":            {trusted, signPayload(untrusted, tx), ErrChain},
		"a chain without Apple's markers":           {unmarked, signPayload(unmarked, tx), ErrChain},
		"signed by a key the leaf does not certify": {trusted, sign(trusted, jose.ES256, forged, tx), ErrSignature},
		"signed with another algorithm":             {trusted, sign(trusted, jose.HS256, key, tx), ErrMalformed},
		"dated ahead of the clock":                  {trusted, signPayload(trusted, ahead), ErrFuture},
		"not a JWS":                                 {trusted, "not.a.jws", ErrMalformed},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var got appleTransaction
			check := appleVerifier{bundleID: bundle, roots: c.root.BuildRoots()}
			if err := check.verify(c.token, now, &got); !errors.Is(err, c.want) {
				t.Fatalf("verify: %v, want %v", err, c.want)
			}
			if c.want == nil && got.OriginalTransactionID != original {
				t.Errorf("verify read %+v", got)
			}
		})
	}
}

// A transaction is this app's auto-renewable subscription, from production or the sandbox, or it is refused.
func TestAppleTransactionsAreThisAppsSubscriptions(t *testing.T) {
	t.Parallel()
	with := func(key string, value any) map[string]any {
		tx := MakeAppleTransaction(bundle, original, product, payer, bought, renews, now)
		tx[key] = value
		return tx
	}
	for name, c := range map[string]struct {
		tx   map[string]any
		want error
	}{
		"production":     {with("environment", "Production"), nil},
		"the sandbox":    {with("environment", "Sandbox"), nil},
		"Xcode":          {with("environment", "Xcode"), ErrEnvironment},
		"another app":    {with("bundleId", "com.example.other"), ErrWrongApp},
		"a consumable":   {with("type", "Consumable"), ErrNotRenewing},
		"with no expiry": {with("expiresDate", 0), ErrNotRenewing},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if _, _, err := newAppleVerifier().verifyTransaction(signPayload(trusted, c.tx), "", now); !errors.Is(err, c.want) {
				t.Errorf("transaction: %v, want %v", err, c.want)
			}
		})
	}
}

// Each state a notification or Apple's status gives, and when its access ends.
func TestAppleStatesGiveTheirAccess(t *testing.T) {
	t.Parallel()
	graceEnds := now.Add(3 * 24 * time.Hour)
	revokedAt := now.Add(-time.Hour)
	const (
		active   = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE
		grace    = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE
		lapsed   = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED
		refunded = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED
		revoked  = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REVOKED
	)
	for name, c := range map[string]struct {
		kind, subtype string
		status        int
		expires       time.Time
		grace         time.Time
		revokedAt     time.Time
		want          apiv1.SubscriptionStatus
		until         time.Time
	}{
		"subscribed, active":                {"SUBSCRIBED", "INITIAL_BUY", appleActive, renews, time.Time{}, time.Time{}, active, renews},
		"renewed, active":                   {"DID_RENEW", "", appleActive, renews, time.Time{}, time.Time{}, active, renews},
		"auto-renew off, active to its end": {"DID_CHANGE_RENEWAL_STATUS", "AUTO_RENEW_DISABLED", appleActive, renews, time.Time{}, time.Time{}, active, renews},
		"in a grace period":                 {"DID_FAIL_TO_RENEW", "GRACE_PERIOD", appleGrace, expired, graceEnds, time.Time{}, grace, graceEnds},
		"in a billing retry":                {"DID_FAIL_TO_RENEW", "", appleRetry, expired, time.Time{}, time.Time{}, lapsed, expired},
		"expired":                           {"EXPIRED", "VOLUNTARY", appleExpired, expired, time.Time{}, time.Time{}, lapsed, expired},
		"grace expired":                     {"GRACE_PERIOD_EXPIRED", "", appleExpired, expired.Add(-time.Hour), expired, time.Time{}, lapsed, expired},
		"refunded":                          {"REFUND", "", appleRevoked, renews, time.Time{}, revokedAt, refunded, revokedAt},
		"revoked by Family Sharing":         {"REVOKE", "", appleRevoked, renews, time.Time{}, revokedAt, revoked, revokedAt},
		"refund reversed":                   {"REFUND_REVERSED", "", appleActive, renews, time.Time{}, time.Time{}, active, renews},
		"no status, a grace period":         {"DID_FAIL_TO_RENEW", "GRACE_PERIOD", 0, expired, graceEnds, time.Time{}, grace, graceEnds},
		"no status, failed to renew":        {"DID_FAIL_TO_RENEW", "", 0, expired, time.Time{}, time.Time{}, lapsed, expired},
		"no status, expired":                {"EXPIRED", "", 0, expired, time.Time{}, time.Time{}, lapsed, expired},
		"no status, paid ahead":             {"OFFER_REDEEMED", "", 0, renews, time.Time{}, time.Time{}, active, renews},
		"no status, paid until the past":    {"PRICE_INCREASE", "", 0, expired, time.Time{}, time.Time{}, lapsed, expired},
		"active by Apple, but its end past": {"DID_RENEW", "", appleActive, expired, time.Time{}, time.Time{}, lapsed, expired},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			tx := MakeAppleTransaction(bundle, original, product, payer, bought, c.expires, now)
			if !c.revokedAt.IsZero() {
				tx["revocationDate"] = c.revokedAt.UnixMilli()
			}
			renewal := ""
			if !c.grace.IsZero() {
				renewal = signPayload(trusted, map[string]any{
					"originalTransactionId": original, "gracePeriodExpiresDate": c.grace.UnixMilli(),
					"signedDate": now.UnixMilli(), "autoRenewProductId": product, "autoRenewStatus": 1,
				})
			}
			payload := MakeAppleNotification("n-1", c.kind, c.subtype, now, signPayload(trusted, tx), renewal, c.status)
			n, err := newAppleVerifier().verifyNotification(signPayload(trusted, payload), now)
			if err != nil {
				t.Fatal(err)
			}
			f := n.fact
			if !n.ok || f.state != c.want || !f.accessUntil.Equal(c.until) {
				t.Errorf("%s until %v (ok %v), want %s until %v", f.state, f.accessUntil, n.ok, c.want, c.until)
			}
			if f.ref != original || f.user != payer || f.product != product || !f.at.Equal(now) ||
				f.store != apiv1.Store_STORE_APP_STORE || n.id != "n-1" {
				t.Errorf("the fact is %+v of notification %s", f, n.id)
			}
		})
	}
}

// A notification that carries no subscription of this app's gives no fact, so the webhook acknowledges it and
// changes nothing; a malformed one is refused.
func TestAppleNotificationsWithoutOurSubscriptionGiveNoFact(t *testing.T) {
	t.Parallel()
	other := MakeAppleTransaction("com.example.other", original, product, payer, bought, renews, now)
	consumable := MakeAppleTransaction(bundle, original, "coins", payer, bought, renews, now)
	consumable["type"] = "Consumable"
	for name, c := range map[string]struct {
		payload map[string]any
		want    error
	}{
		"a test":         {MakeAppleNotification("n-1", "TEST", "", now, "", "", 0), nil},
		"another app's":  {MakeAppleNotification("n-1", "SUBSCRIBED", "", now, signPayload(trusted, other), "", 1), nil},
		"a consumable's": {MakeAppleNotification("n-1", "REFUND", "", now, signPayload(trusted, consumable), "", 0), nil},
		"no id":          {MakeAppleNotification("", "TEST", "", now, "", "", 0), ErrMalformed},
		"a forged transaction inside": {
			MakeAppleNotification("n-1", "SUBSCRIBED", "", now,
				signPayload(untrusted, MakeAppleTransaction(bundle, original, product, payer, bought, renews, now)), "", 1),
			ErrChain,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			n, err := newAppleVerifier().verifyNotification(signPayload(trusted, c.payload), now)
			if !errors.Is(err, c.want) || n.ok {
				t.Errorf("notification: %+v, %v, want no fact and %v", n, err, c.want)
			}
			if c.want == nil && n.id != "n-1" {
				t.Errorf("the notice's id is %q", n.id)
			}
		})
	}
}

// A billing period starts at the transaction's purchase, or a month before its expiry when Apple gives no sensible
// purchase date.
func TestApplePeriodsStartAtThePurchase(t *testing.T) {
	t.Parallel()
	ends := time.Date(2030, 3, 31, 9, 0, 0, 0, time.UTC)
	for name, c := range map[string]struct {
		purchased time.Time
		want      time.Time
	}{
		"at the purchase":                  {ends.Add(-30 * 24 * time.Hour), ends.Add(-30 * 24 * time.Hour)},
		"with none, a month before":        {time.Time{}, time.Date(2030, 2, 28, 9, 0, 0, 0, time.UTC)},
		"bought after its end, a month on": {ends.Add(time.Hour), time.Date(2030, 2, 28, 9, 0, 0, 0, time.UTC)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			tx := MakeAppleTransaction(bundle, original, product, payer, c.purchased, ends, now)
			if c.purchased.IsZero() {
				delete(tx, "purchaseDate")
			}
			got, renewal, err := newAppleVerifier().verifyTransaction(signPayload(trusted, tx), "", now)
			if err != nil {
				t.Fatal(err)
			}
			if f := deriveAppleFact(got, renewal, appleActive, "", "", now, now); !f.periodStart.Equal(c.want) {
				t.Errorf("the period starts %v, want %v", f.periodStart, c.want)
			}
		})
	}
}
