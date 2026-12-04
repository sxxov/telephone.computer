package billing

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/server/google"
	"telephone.computer/server/harness/appstore"
	"telephone.computer/server/harness/play"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

// The stores' API credentials the owner's consoles would give out, as the tests make them: an App Store Connect key
// (P-256) with its id and issuer, and a Play service account's RSA key with its email.
const (
	keyID    = "2X9R4HXF34"
	issuerID = "57246542-96fe-1a63-e053-0824d011072a"
	account  = "billing@telephone-test.iam.gserviceaccount.com"
)

var (
	appStoreKey = requireKey(ecdsa.GenerateKey(elliptic.P256(), rand.Reader))
	playKey     = requireKey(rsa.GenerateKey(rand.Reader, 2048))
	playStore   = play.Store{Host: PlayStoreAPI, Package: packageName, Email: account, Key: playKey}
)

func requireKey[K any](key K, err error) K {
	if err != nil {
		panic(err)
	}
	return key
}

// encodeSecretPEM returns key as server/config holds it: PKCS #8 PEM in a Secret.
func encodeSecretPEM(key any) sensitive.Secret {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		panic(err)
	}
	return sensitive.NewSecret(string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})))
}

func newAppStoreAPI(client *http.Client) *appStoreAPI {
	return &appStoreAPI{client: client, bundleID: bundle, keyID: keyID, issuerID: issuerID, key: encodeSecretPEM(appStoreKey)}
}

func newPlayStoreAPI(client *http.Client) *playStoreAPI {
	account := config.ServiceAccount{Email: account, Key: encodeSecretPEM(playKey)}
	return &playStoreAPI{client: client, packageName: packageName, tokens: google.New(account, playStoreScope, client)}
}

// The App Store Server API's token is a JWT the App Store Connect key signs, naming the key, its issuer and the app,
// for five minutes, as Apple documents it.
func TestAppStoreTokensNameTheKeyItsIssuerAndTheApp(t *testing.T) {
	t.Parallel()
	token, err := newAppStoreAPI(nil).signToken(now)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{jose.ES256})
	if err != nil {
		t.Fatal(err)
	}
	if h := parsed.Headers[0]; h.KeyID != keyID || h.ExtraHeaders["typ"] != "JWT" {
		t.Errorf("the token's header names key %q, type %v; want %q, JWT", h.KeyID, h.ExtraHeaders["typ"], keyID)
	}
	var claims map[string]any
	if err := parsed.Claims(&appStoreKey.PublicKey, &claims); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{
		"iss": issuerID, "iat": float64(now.Unix()), "exp": float64(now.Add(5 * time.Minute).Unix()),
		"aud": "appstoreconnect-v1", "bid": bundle,
	}
	if fmt.Sprint(claims) != fmt.Sprint(want) {
		t.Errorf("the token claims %v; want %v", claims, want)
	}
}

// Apple's answer for a subscription comes from production, or else from the sandbox, which alone knows TestFlight's
// and App Review's purchases; neither knowing it is no error, and a store that cannot answer now is asked again later.
func TestAppStoreStatusesComeFromProductionOrTheSandbox(t *testing.T) {
	t.Parallel()
	known := appleAnswer{
		SignedTransactionInfo: "transaction.of." + original, SignedRenewalInfo: "renewal.of." + original, Status: 1,
		OriginalTransactionID: original,
	}
	for name, tc := range map[string]struct {
		exchanges []stub.Exchange
		answer    appleAnswer
		found     bool
		err       error
	}{
		"production knows it": {
			exchanges: []stub.Exchange{appstore.AnswerPlaceholderStatus(AppStoreProduction, bundle, original, original, 1)}, answer: known, found: true,
		},
		"the sandbox knows it": {
			exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 404, stub.Body(`{"errorCode":4040010}`)),
				appstore.AnswerPlaceholderStatus(AppStoreSandbox, bundle, original, original, 1)}, answer: known, found: true,
		},
		"neither knows it": {
			exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 404, nil), appstore.AnswerStatus(AppStoreSandbox, original, 404, nil)},
		},
		"the answer holds another subscription": {
			exchanges: []stub.Exchange{appstore.AnswerPlaceholderStatus(AppStoreProduction, bundle, original, "2000000000000002", 1),
				appstore.AnswerStatus(AppStoreSandbox, original, 404, nil)},
		},
		"production is down":         {exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 503, nil)}, err: ErrStoreUnavailable},
		"production is overloaded":   {exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 429, nil)}, err: ErrStoreUnavailable},
		"production refuses the key": {exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 401, nil)}, err: ErrStoreUnavailable},
		"the answer is not its shape": {
			exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 200, stub.Body(`{"data":{}}`))}, err: ErrStoreUnavailable,
		},
		"the answer is too long": {
			exchanges: []stub.Exchange{appstore.AnswerStatus(AppStoreProduction, original, 200, stub.Body(`"`+strings.Repeat("a", 1<<20)+`"`))},
			err:       ErrStoreUnavailable,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stubbed := stub.New(t, tc.exchanges...)
			got, found, err := newAppStoreAPI(stubbed).fetchStatus(t.Context(), original)
			if got != tc.answer || found != tc.found || !errors.Is(err, tc.err) {
				t.Errorf("status = %+v, %v, %v; want %+v, %v, %v", got, found, err, tc.answer, tc.found, tc.err)
			}
			for _, sent := range stub.ListSent(stubbed) {
				bearer := sent.Authorization
				token, ok := strings.CutPrefix(bearer, "Bearer ")
				parsed, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{jose.ES256})
				if !ok || err != nil || parsed.Claims(&appStoreKey.PublicKey) != nil {
					t.Errorf("a request carried %q, not a bearer token the App Store Connect key signed", bearer)
				}
			}
		})
	}
}

// A purchase is read with an access token the service account asks Google for, held until a minute before it ends:
// reads meanwhile reuse it, and the read after asks again.
func TestPlayPurchasesAreReadWithAnAccessTokenHeldUntilItEnds(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		renewed := start.Add(3599*time.Second - time.Minute)
		purchase := string(encodeJSON(MakePlayPurchase("SUBSCRIPTION_STATE_ACTIVE", "space1", "team", payer, renews)))
		stubbed := stub.New(t, playStore.AnswerAccess(start, "ya29.first"), playStore.AnswerPurchase(purchaseToken, 200, purchase),
			playStore.AnswerPurchase(purchaseToken, 200, purchase), playStore.AnswerAccess(renewed, "ya29.second"),
			playStore.AnswerPurchase(purchaseToken, 200, purchase))
		p := newPlayStoreAPI(stubbed)
		for _, wait := range []time.Duration{0, time.Until(renewed) - time.Second, time.Second} {
			time.Sleep(wait)
			body, found, err := p.readPurchase(t.Context(), purchaseToken)
			if string(body) != purchase || !found || err != nil {
				t.Fatalf("purchase = %s, %v, %v; want the purchase", body, found, err)
			}
		}
		want := []string{"", "Bearer ya29.first", "Bearer ya29.first", "", "Bearer ya29.second"}
		var got []string
		for _, sent := range stub.ListSent(stubbed) {
			got = append(got, sent.Authorization)
		}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("the requests carried %q; want %q", got, want)
		}
	})
}

// Reads at once, as webhooks and rechecks make them, ask Google for one access token between them.
func TestPlayReadsAtOnceShareOneAccessToken(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const reads = 8
		exchanges := []stub.Exchange{playStore.AnswerAccess(time.Now(), "ya29.first")}
		for i := range reads {
			exchanges = append(exchanges, playStore.AnswerPurchase(fmt.Sprint("token-", i), 404, ""))
		}
		p := newPlayStoreAPI(stub.New(t, exchanges...))
		errs := make(chan error, reads)
		for i := range reads {
			go func() {
				_, _, err := p.readPurchase(t.Context(), fmt.Sprint("token-", i))
				errs <- err
			}()
		}
		for range reads {
			if err := <-errs; err != nil {
				t.Error(err)
			}
		}
	})
}

// Play knowing no such token is no error; a refused access token is asked for again on the next read, and a store
// that cannot answer now is asked again later, with the token it gave kept.
func TestPlayPurchaseReadsThatFail(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		read  stub.Exchange
		again bool // whether the next read asks for a new token
		err   error
	}{
		"a malformed token":      {read: playStore.AnswerPurchase(purchaseToken, 400, "")},
		"a token Play forgot":    {read: playStore.AnswerPurchase(purchaseToken, 410, "")},
		"an unknown token":       {read: playStore.AnswerPurchase(purchaseToken, 404, "")},
		"a refused access token": {read: playStore.AnswerPurchase(purchaseToken, 401, ""), again: true, err: ErrStoreUnavailable},
		"an account without the app": {
			read: playStore.AnswerPurchase(purchaseToken, 403, ""), again: true, err: ErrStoreUnavailable,
		},
		"Play is down":       {read: playStore.AnswerPurchase(purchaseToken, 503, ""), err: ErrStoreUnavailable},
		"Play is overloaded": {read: playStore.AnswerPurchase(purchaseToken, 429, ""), err: ErrStoreUnavailable},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				exchanges := []stub.Exchange{playStore.AnswerAccess(time.Now(), "ya29.first"), tc.read}
				if tc.again {
					exchanges = append(exchanges, playStore.AnswerAccess(time.Now(), "ya29.second"))
				}
				exchanges = append(exchanges, playStore.AnswerPurchase("next", 404, ""))
				p := newPlayStoreAPI(stub.New(t, exchanges...))
				body, found, err := p.readPurchase(t.Context(), purchaseToken)
				if body != nil || found || !errors.Is(err, tc.err) {
					t.Errorf("purchase = %s, %v, %v; want none, %v", body, found, err, tc.err)
				}
				if _, _, err := p.readPurchase(t.Context(), "next"); err != nil {
					t.Errorf("the next read failed: %v", err)
				}
			})
		})
	}
}

// A token endpoint that gives no access token, or cannot be reached, fails that read alone; printing the client,
// which holds the keys and the access token, shows none of them.
func TestPlayAccessFailuresAndPrintingTheClient(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		refused := playStore.AnswerAccessRefused(time.Now())
		empty := playStore.AnswerAccess(time.Now(), "")
		stubbed := stub.New(t, refused, empty, playStore.AnswerAccess(time.Now(), "ya29."+sink.Sentinel),
			playStore.AnswerPurchase(purchaseToken, 404, ""))
		p := newPlayStoreAPI(stubbed)
		for range 2 {
			if _, _, err := p.readPurchase(t.Context(), purchaseToken); !errors.Is(err, ErrStoreUnavailable) {
				t.Errorf("a read without an access token failed with %v; want ErrStoreUnavailable", err)
			}
		}
		if _, _, err := p.readPurchase(t.Context(), purchaseToken); err != nil {
			t.Fatal(err)
		}
		a := newAppStoreAPI(nil)
		for _, printed := range []string{
			fmt.Sprintf("%v", p), fmt.Sprintf("%+v", p), fmt.Sprintf("%#v", p), fmt.Sprintf("%+v", a),
			fmt.Sprintf("%#v", a),
		} {
			if form, holds := sink.FindSentinel(printed); holds || strings.Contains(printed, "PRIVATE KEY") {
				t.Errorf("printing a store client shows a credential, %s: %s", form, printed)
			}
		}
	})
}

// A store key that does not parse, or is not its store's kind, is refused with parseKey's one error, so nothing of
// what the parser said reaches a client. Load makes both unreachable; the refusal stays one constant if it does not.
func TestAKeyThatDoesNotParseIsRefusedWithOneError(t *testing.T) {
	t.Parallel()
	der, err := x509.MarshalPKCS8PrivateKey(playKey)
	if err != nil {
		t.Fatal(err)
	}
	broken := sensitive.NewSecret(string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der[:len(der)/2]})))
	for name, secret := range map[string]sensitive.Secret{
		"not PEM":      sensitive.NewSecret(sink.Sentinel),
		"not PKCS #8":  broken,
		"another kind": encodeSecretPEM(playKey),
	} {
		if _, err := parseKey[*ecdsa.PrivateKey](secret); err != errKey {
			t.Errorf("%s: parseKey = %v; want %v", name, err, errKey)
		}
	}
}
