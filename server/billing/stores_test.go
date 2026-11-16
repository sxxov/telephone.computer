package billing

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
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
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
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
	appStoreKey = mustKey(ecdsa.GenerateKey(elliptic.P256(), rand.Reader))
	playKey     = mustKey(rsa.GenerateKey(rand.Reader, 2048))
)

func mustKey[K any](key K, err error) K {
	if err != nil {
		panic(err)
	}
	return key
}

// secretPEM is key as server/config holds it: PKCS #8 PEM in a Secret.
func secretPEM(key any) sensitive.Secret {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		panic(err)
	}
	return sensitive.NewSecret(string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})))
}

func appStoreClient(client *http.Client) *appStoreAPI {
	return &appStoreAPI{client: client, bundleID: bundle, keyID: keyID, issuerID: issuerID, key: secretPEM(appStoreKey)}
}

func playClient(client *http.Client) *playAPI {
	account := config.ServiceAccount{Email: account, Key: secretPEM(playKey)}
	return &playAPI{client: client, packageName: packageName, tokens: google.New(account, playScope, client)}
}

// The App Store Server API's token is a JWT the App Store Connect key signs, naming the key, its issuer and the app,
// for five minutes, as Apple documents it.
func TestAppStoreTokensNameTheKeyItsIssuerAndTheApp(t *testing.T) {
	t.Parallel()
	token, err := appStoreClient(nil).token(now)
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

// appleStatuses is the App Store Server API's StatusResponse holding the subscription original with Apple's status
// and signed records.
func appleStatuses(original string, status int) string {
	return string(mustJSON(map[string]any{
		"environment": "Production", "bundleId": bundle, "appAppleId": 1234567890,
		"data": []any{map[string]any{"subscriptionGroupIdentifier": "21000001", "lastTransactions": []any{
			map[string]any{
				"originalTransactionId": original, "status": status, "signedTransactionInfo": "transaction.of." + original,
				"signedRenewalInfo": "renewal.of." + original,
			},
		}}},
	}))
}

// Apple's answer for a subscription comes from production, or else from the sandbox, which alone knows TestFlight's
// and App Review's purchases; neither knowing it is no error, and a store that cannot answer now is asked again later.
func TestAppStoreStatusesComeFromProductionOrTheSandbox(t *testing.T) {
	t.Parallel()
	production := AppStoreProduction + "/inApps/v1/subscriptions/" + original
	sandbox := AppStoreSandbox + "/inApps/v1/subscriptions/" + original
	answer := func(url string, status int, body string) httpstub.Exchange {
		return httpstub.Exchange{
			Request:  httpstub.Request{Method: http.MethodGet, URL: url},
			Response: httpstub.Response{Status: status, Body: httpstub.Body(body)},
		}
	}
	known := appleAnswer{
		SignedTransactionInfo: "transaction.of." + original, SignedRenewalInfo: "renewal.of." + original, Status: 1,
		OriginalTransactionID: original,
	}
	for name, tc := range map[string]struct {
		exchanges []httpstub.Exchange
		answer    appleAnswer
		found     bool
		err       error
	}{
		"production knows it": {
			exchanges: []httpstub.Exchange{answer(production, 200, appleStatuses(original, 1))}, answer: known, found: true,
		},
		"the sandbox knows it": {
			exchanges: []httpstub.Exchange{answer(production, 404, `{"errorCode":4040010}`),
				answer(sandbox, 200, appleStatuses(original, 1))}, answer: known, found: true,
		},
		"neither knows it": {
			exchanges: []httpstub.Exchange{answer(production, 404, ""), answer(sandbox, 404, "")},
		},
		"the answer holds another subscription": {
			exchanges: []httpstub.Exchange{answer(production, 200, appleStatuses("2000000000000002", 1)),
				answer(sandbox, 404, "")},
		},
		"production is down":         {exchanges: []httpstub.Exchange{answer(production, 503, "")}, err: ErrStoreUnavailable},
		"production is overloaded":   {exchanges: []httpstub.Exchange{answer(production, 429, "")}, err: ErrStoreUnavailable},
		"production refuses the key": {exchanges: []httpstub.Exchange{answer(production, 401, "")}, err: ErrStoreUnavailable},
		"the answer is not its shape": {
			exchanges: []httpstub.Exchange{answer(production, 200, `{"data":{}}`)}, err: ErrStoreUnavailable,
		},
		"the answer is too long": {
			exchanges: []httpstub.Exchange{answer(production, 200, `"`+strings.Repeat("a", 1<<20)+`"`)},
			err:       ErrStoreUnavailable,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stub := httpstub.New(t, tc.exchanges...)
			got, found, err := appStoreClient(stub).status(t.Context(), original)
			if got != tc.answer || found != tc.found || !errors.Is(err, tc.err) {
				t.Errorf("status = %+v, %v, %v; want %+v, %v, %v", got, found, err, tc.answer, tc.found, tc.err)
			}
			for _, sent := range httpstub.SentTo(stub) {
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

// playAssertion is the assertion the service account must send Google's token endpoint at now, spelled out as Google
// documents it: an RS256 JWT, from the account, for the Play Developer API's scope, to the token endpoint, for an
// hour. RS256 signs deterministically, so the stub matches it byte for byte.
func playAssertion(now time.Time) string {
	encode := base64.RawURLEncoding.EncodeToString
	signing := encode([]byte(`{"alg":"RS256","typ":"JWT"}`)) + "." + encode(fmt.Appendf(nil,
		`{"aud":"https://oauth2.googleapis.com/token","exp":%d,"iat":%d,"iss":%q,`+
			`"scope":"https://www.googleapis.com/auth/androidpublisher"}`, now.Add(time.Hour).Unix(), now.Unix(), account))
	digest := sha256.Sum256([]byte(signing))
	signature := mustKey(rsa.SignPKCS1v15(nil, playKey, crypto.SHA256, digest[:]))
	return signing + "." + encode(signature)
}

// tokenExchange is Google's token endpoint giving access for the assertion the account signs at now.
func tokenExchange(now time.Time, access string) httpstub.Exchange {
	return httpstub.Post(google.TokenURI,
		"assertion="+playAssertion(now)+"&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer",
		httpstub.Response{Status: 200, Body: httpstub.Body(
			`{"access_token":"` + access + `","expires_in":3599,"token_type":"Bearer"}`)})
}

// purchaseRead is the Play Developer API answering a read of the purchase under token.
func purchaseRead(token string, status int, body string) httpstub.Exchange {
	return httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodGet, URL: PlayAPI + "/androidpublisher/v3/applications/" +
			packageName + "/purchases/subscriptionsv2/tokens/" + token},
		Response: httpstub.Response{Status: status, Body: httpstub.Body(body)},
	}
}

// A purchase is read with an access token the service account asks Google for, held until a minute before it ends:
// reads meanwhile reuse it, and the read after asks again.
func TestPlayPurchasesAreReadWithAnAccessTokenHeldUntilItEnds(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		renewed := start.Add(3599*time.Second - time.Minute)
		purchase := string(mustJSON(PlayPurchase("SUBSCRIPTION_STATE_ACTIVE", "space1", "team", payer, renews)))
		stub := httpstub.New(t, tokenExchange(start, "ya29.first"), purchaseRead(purchaseToken, 200, purchase),
			purchaseRead(purchaseToken, 200, purchase), tokenExchange(renewed, "ya29.second"),
			purchaseRead(purchaseToken, 200, purchase))
		p := playClient(stub)
		for _, wait := range []time.Duration{0, time.Until(renewed) - time.Second, time.Second} {
			time.Sleep(wait)
			body, found, err := p.purchase(t.Context(), purchaseToken)
			if string(body) != purchase || !found || err != nil {
				t.Fatalf("purchase = %s, %v, %v; want the purchase", body, found, err)
			}
		}
		want := []string{"", "Bearer ya29.first", "Bearer ya29.first", "", "Bearer ya29.second"}
		var got []string
		for _, sent := range httpstub.SentTo(stub) {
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
		exchanges := []httpstub.Exchange{tokenExchange(time.Now(), "ya29.first")}
		for i := range reads {
			exchanges = append(exchanges, purchaseRead(fmt.Sprint("token-", i), 404, ""))
		}
		p := playClient(httpstub.New(t, exchanges...))
		errs := make(chan error, reads)
		for i := range reads {
			go func() {
				_, _, err := p.purchase(t.Context(), fmt.Sprint("token-", i))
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
		read  httpstub.Exchange
		again bool // whether the next read asks for a new token
		err   error
	}{
		"a malformed token":      {read: purchaseRead(purchaseToken, 400, "")},
		"a token Play forgot":    {read: purchaseRead(purchaseToken, 410, "")},
		"an unknown token":       {read: purchaseRead(purchaseToken, 404, "")},
		"a refused access token": {read: purchaseRead(purchaseToken, 401, ""), again: true, err: ErrStoreUnavailable},
		"an account without the app": {
			read: purchaseRead(purchaseToken, 403, ""), again: true, err: ErrStoreUnavailable,
		},
		"Play is down":       {read: purchaseRead(purchaseToken, 503, ""), err: ErrStoreUnavailable},
		"Play is overloaded": {read: purchaseRead(purchaseToken, 429, ""), err: ErrStoreUnavailable},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				exchanges := []httpstub.Exchange{tokenExchange(time.Now(), "ya29.first"), tc.read}
				if tc.again {
					exchanges = append(exchanges, tokenExchange(time.Now(), "ya29.second"))
				}
				exchanges = append(exchanges, purchaseRead("next", 404, ""))
				p := playClient(httpstub.New(t, exchanges...))
				body, found, err := p.purchase(t.Context(), purchaseToken)
				if body != nil || found || !errors.Is(err, tc.err) {
					t.Errorf("purchase = %s, %v, %v; want none, %v", body, found, err, tc.err)
				}
				if _, _, err := p.purchase(t.Context(), "next"); err != nil {
					t.Errorf("the next read failed: %v", err)
				}
			})
		})
	}
}

// A token endpoint that gives no access token, or cannot be reached, fails the read for now; printing the client,
// which holds the keys and the access token, shows none of them.
func TestPlayAccessFailuresAndPrintingTheClient(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		refused := httpstub.Post(google.TokenURI,
			"assertion="+playAssertion(time.Now())+"&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer",
			httpstub.Response{Status: 400, Body: httpstub.Body(`{"error":"invalid_grant"}`)})
		empty := tokenExchange(time.Now(), "")
		stub := httpstub.New(t, refused, empty, tokenExchange(time.Now(), "ya29."+logtest.Sentinel),
			purchaseRead(purchaseToken, 404, ""))
		p := playClient(stub)
		for range 2 {
			if _, _, err := p.purchase(t.Context(), purchaseToken); !errors.Is(err, ErrStoreUnavailable) {
				t.Errorf("a read without an access token failed with %v; want ErrStoreUnavailable", err)
			}
		}
		if _, _, err := p.purchase(t.Context(), purchaseToken); err != nil {
			t.Fatal(err)
		}
		a := appStoreClient(nil)
		for _, printed := range []string{
			fmt.Sprintf("%v", p), fmt.Sprintf("%+v", p), fmt.Sprintf("%#v", p), fmt.Sprintf("%+v", a),
			fmt.Sprintf("%#v", a),
		} {
			if form, holds := logtest.Holds(printed); holds || strings.Contains(printed, "PRIVATE KEY") {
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
		"not PEM":      sensitive.NewSecret(logtest.Sentinel),
		"not PKCS #8":  broken,
		"another kind": secretPEM(playKey),
	} {
		if _, err := parseKey[*ecdsa.PrivateKey](secret); err != errKey {
			t.Errorf("%s: parseKey = %v; want %v", name, err, errKey)
		}
	}
}
