package billing

import (
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/asn1"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/go-jose/go-jose/v4"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// The extensions Apple marks its App Store signing certificates with, which set them apart from Apple's other
// certificates under the same root, as Apple's own server libraries check: one on the leaf, one on the intermediate.
var (
	appleLeafMarker         = asn1.ObjectIdentifier{1, 2, 840, 113635, 100, 6, 11, 1}
	appleIntermediateMarker = asn1.ObjectIdentifier{1, 2, 840, 113635, 100, 6, 2, 1}
)

// appleSubscription is the type of an auto-renewable subscription's transaction.
const appleSubscription = "Auto-Renewable Subscription"

// The App Store environments the server accepts. Sandbox is TestFlight's and App Review's, which reviews against the
// production server, so every server accepts it; only accounts the owner makes in App Store Connect can buy there.
// Xcode's and local StoreKit testing sign with certificates of their own, which no chain check passes anyway.
var appleEnvironments = []string{"Production", "Sandbox"}

// appleVerifier checks what the App Store signs for one app.
type appleVerifier struct {
	// bundleID is the app's: a record for another app is refused.
	bundleID string
	// roots are the certificates an App Store chain may end at: Apple's (LoadAppleRoots), or a test's own.
	roots *x509.CertPool
}

// appleTransaction is what billing reads of a JWSTransactionDecodedPayload. Times are Unix milliseconds, 0 for none.
type appleTransaction struct {
	OriginalTransactionID string `json:"originalTransactionId"`
	BundleID              string `json:"bundleId"`
	ProductID             string `json:"productId"`
	Type                  string `json:"type"`
	Environment           string `json:"environment"`
	AppAccountToken       string `json:"appAccountToken"`
	SignedDate            int64  `json:"signedDate"`
	PurchaseDate          int64  `json:"purchaseDate"`
	ExpiresDate           int64  `json:"expiresDate"`
	RevocationDate        int64  `json:"revocationDate"`
}

// appleRenewal is what billing reads of a JWSRenewalInfoDecodedPayload: when a grace period Apple granted ends.
type appleRenewal struct {
	GracePeriodExpiresDate int64 `json:"gracePeriodExpiresDate"`
}

// appleNotification is what billing reads of a responseBodyV2DecodedPayload, an App Store Server Notification.
type appleNotification struct {
	NotificationType string `json:"notificationType"`
	Subtype          string `json:"subtype"`
	NotificationUUID string `json:"notificationUUID"`
	SignedDate       int64  `json:"signedDate"`
	Data             struct {
		SignedTransactionInfo string `json:"signedTransactionInfo"`
		SignedRenewalInfo     string `json:"signedRenewalInfo"`
		Status                int    `json:"status"`
	} `json:"data"`
}

// Apple's status of a subscription, in a notification's data or the App Store Server API's answer; 0 when neither
// says.
const (
	appleActive  = 1
	appleExpired = 2
	appleRetry   = 3
	appleGrace   = 4
	appleRevoked = 5
)

// verify reads token, a compact JWS, into v once its chain is the App Store's at the time it was signed and its
// signature holds; fields billing does not read are ignored, since Apple adds fields as it pleases. The chain is
// checked as of the record's own signed date, as Apple's libraries check it without online checks, since a
// certificate that has since expired still proves what it signed: the date is read before the signature is checked
// for that alone, and a record dated ahead of now is refused.
func (a appleVerifier) verify(token string, now time.Time, v any) error {
	jws, err := jose.ParseSignedCompact(token, []jose.SignatureAlgorithm{jose.ES256})
	if err != nil || len(jws.Signatures) != 1 {
		return ErrMalformed
	}
	var dated struct {
		SignedDate int64 `json:"signedDate"`
	}
	if json.Unmarshal(jws.UnsafePayloadWithoutVerification(), &dated) != nil {
		return ErrMalformed
	}
	at := now
	if signed := parseMillis(dated.SignedDate); !signed.IsZero() {
		if signed.After(now.Add(skew)) {
			return ErrFuture
		}
		at = pickEarlier(signed, now)
	}
	chains, err := jws.Signatures[0].Protected.Certificates(x509.VerifyOptions{
		Roots: a.roots, CurrentTime: at, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageAny},
	})
	if err != nil || !slices.ContainsFunc(chains, isAppleChain) {
		return ErrChain
	}
	payload, err := jws.Verify(chains[0][0].PublicKey)
	if err != nil {
		return ErrSignature
	}
	if json.Unmarshal(payload, v) != nil {
		return ErrMalformed
	}
	return nil
}

// isAppleChain reports whether chain is leaf, intermediate and root, the first two marked as App Store signing
// certificates.
func isAppleChain(chain []*x509.Certificate) bool {
	return len(chain) == 3 && isMarked(chain[0], appleLeafMarker) && isMarked(chain[1], appleIntermediateMarker)
}

func isMarked(cert *x509.Certificate, marker asn1.ObjectIdentifier) bool {
	return slices.ContainsFunc(cert.Extensions, func(e pkix.Extension) bool { return e.Id.Equal(marker) })
}

// verifyTransaction verifies a signed transaction, and its renewal record unless signedRenewal is empty, as this app's
// auto-renewable subscription.
func (a appleVerifier) verifyTransaction(signedTransaction, signedRenewal string, now time.Time) (
	appleTransaction, appleRenewal, error,
) {
	var t appleTransaction
	var r appleRenewal
	if err := a.verify(signedTransaction, now, &t); err != nil {
		return t, r, err
	}
	switch {
	case t.BundleID != a.bundleID:
		return t, r, ErrWrongApp
	case t.Type != appleSubscription || t.ExpiresDate == 0 || t.OriginalTransactionID == "" || t.ProductID == "":
		return t, r, ErrNotRenewing
	case !slices.Contains(appleEnvironments, t.Environment):
		return t, r, ErrEnvironment
	}
	if signedRenewal != "" {
		if err := a.verify(signedRenewal, now, &r); err != nil {
			return t, r, err
		}
	}
	return t, r, nil
}

// deriveAppleFact returns what a transaction, its renewal record, Apple's status and the notification they came in say,
// as of at, when Apple signed what they came in.
func deriveAppleFact(t appleTransaction, r appleRenewal, status int, kind, subtype string, at, now time.Time) fact {
	state, until := deriveAppleState(t, r, status, kind, subtype, at, now)
	expires := parseMillis(t.ExpiresDate)
	start := parseMillis(t.PurchaseDate)
	if start.IsZero() || !start.Before(expires) {
		start = findMonthBefore(expires)
	}
	return settle(fact{
		store: apiv1.Store_STORE_APP_STORE, ref: t.OriginalTransactionID, user: strings.ToLower(t.AppAccountToken),
		product: t.ProductID, state: state, accessUntil: until, periodStart: start, at: at,
	}, now)
}

// deriveAppleState returns the state Apple's records give, and when access ends or ended: a refund or a revocation
// first, then Apple's status, then the notification's type, then the expiry alone. Access lasts through a grace period
// Apple granted, so a lapsed or grace subscription's access ends at the later of its expiry and its grace period's end.
func deriveAppleState(t appleTransaction, r appleRenewal, status int, kind, subtype string, at, now time.Time) (
	apiv1.SubscriptionStatus, time.Time,
) {
	expires := parseMillis(t.ExpiresDate)
	paidEnd := pickLater(expires, parseMillis(r.GracePeriodExpiresDate))
	if t.RevocationDate != 0 || status == appleRevoked {
		taken := at
		if t.RevocationDate != 0 {
			taken = parseMillis(t.RevocationDate)
		}
		if kind == "REVOKE" {
			return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REVOKED, pickEarlier(expires, taken)
		}
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED, pickEarlier(expires, taken)
	}
	switch status {
	case appleActive:
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, expires
	case appleExpired, appleRetry:
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, paidEnd
	case appleGrace:
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE, paidEnd
	}
	switch {
	case kind == "EXPIRED" || kind == "GRACE_PERIOD_EXPIRED":
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, paidEnd
	case kind == "DID_FAIL_TO_RENEW" && subtype == "GRACE_PERIOD":
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE, paidEnd
	case kind == "DID_FAIL_TO_RENEW":
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, paidEnd
	case expires.After(now):
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, expires
	}
	return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, paidEnd
}

// notice is what a store notification says: its id at the store, which a redelivery repeats, and the fact it gives,
// unless it changes no subscription of this app's (ok false).
type notice struct {
	id   string
	fact fact
	ok   bool
}

// verifyNotification verifies an App Store Server Notification v2, the signedPayload Apple posts, and the records
// inside it. A notification that carries no subscription's transaction, such as a test, a consumable's or an external
// purchase's, gives no fact; so does one for another app, which Apple's console can point here by mistake, after its
// signature passed.
func (a appleVerifier) verifyNotification(signedPayload string, now time.Time) (notice, error) {
	var n appleNotification
	if err := a.verify(signedPayload, now, &n); err != nil {
		return notice{}, err
	}
	if n.NotificationUUID == "" || n.SignedDate == 0 {
		return notice{}, ErrMalformed
	}
	if n.Data.SignedTransactionInfo == "" {
		return notice{id: n.NotificationUUID}, nil
	}
	t, r, err := a.verifyTransaction(n.Data.SignedTransactionInfo, n.Data.SignedRenewalInfo, now)
	switch {
	case errors.Is(err, ErrWrongApp) || errors.Is(err, ErrNotRenewing):
		return notice{id: n.NotificationUUID}, nil
	case err != nil:
		return notice{}, err
	}
	f := deriveAppleFact(t, r, n.Data.Status, n.NotificationType, n.Subtype, parseMillis(n.SignedDate), now)
	return notice{id: n.NotificationUUID, fact: f, ok: true}, nil
}
