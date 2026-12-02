package billing

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/asn1"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"time"

	"github.com/go-jose/go-jose/v4"
)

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
