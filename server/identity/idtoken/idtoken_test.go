package idtoken_test

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
)

const (
	client = "client-1.apps.googleusercontent.com"
	nonce  = "a-nonce-the-device-made-for-one-sign-in"
)

// The provider's signing keys, and a key it never published under k1.
var k1, k2, forged = mustKey(), mustKey(), mustKey()

func mustKey() *rsa.PrivateKey {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return key
}

// keySet is a JWKS publishing each key under its id.
func keySet(keys map[string]*rsa.PrivateKey) httpstub.Body {
	var set jose.JSONWebKeySet
	for kid, key := range keys {
		set.Keys = append(set.Keys, jose.JSONWebKey{Key: &key.PublicKey, KeyID: kid, Algorithm: "RS256", Use: "sig"})
	}
	body, err := json.Marshal(set)
	if err != nil {
		panic(err)
	}
	return body
}

// published is Google answering its JWKS with status and body.
func published(status int, body httpstub.Body) httpstub.Exchange {
	return httpstub.Exchange{
		Request:  httpstub.Request{Method: http.MethodGet, URL: idtoken.GoogleKeys},
		Response: httpstub.Response{Status: status, Body: body},
	}
}

// good are the claims of a Google token that passes, issued now.
func good() map[string]any {
	now := time.Now()
	return map[string]any{
		"iss": "https://accounts.google.com", "aud": client, "sub": logtest.Sentinel,
		"iat": now.Unix(), "exp": now.Add(time.Hour).Unix(), "nonce": digest.Sum(digest.SignInNonce, nonce),
	}
}

// sign signs claims as alg with key, naming kid.
func sign(alg jose.SignatureAlgorithm, key any, kid string, claims map[string]any) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: alg, Key: key},
		(&jose.SignerOptions{}).WithType("JWT").WithHeader("kid", kid))
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(claims).Serialize()
}

// checkCase is a Google token Check is given: good's claims, changed, signed by k1 under its id, unless the case says
// otherwise.
type checkCase struct {
	name     string
	provider apiv1.Provider
	alg      jose.SignatureAlgorithm
	key      any
	kid      string
	change   map[string]any // over good's claims; nil deletes one, and a time.Duration is that long after the check
	token    string         // instead of signing
	want     error
}

// signed returns the case's token as checked at now, and the claims it carries.
func (tc checkCase) signed(now time.Time) (string, map[string]any, error) {
	claims := good()
	for k, v := range tc.change {
		if d, ok := v.(time.Duration); ok {
			v = now.Add(d).Unix()
		}
		if claims[k] = v; v == nil {
			delete(claims, k)
		}
	}
	if tc.token != "" {
		return tc.token, claims, nil
	}
	alg, key, kid := jose.RS256, any(k1), "k1"
	if tc.alg != "" {
		alg = tc.alg
	}
	if tc.key != nil {
		key = tc.key
	}
	if tc.kid != "" {
		kid = tc.kid
	}
	token, err := sign(alg, key, kid, claims)
	return token, claims, err
}

// sentAs is the provider the case's token is sent as: Google, unless the case says otherwise.
func (tc checkCase) sentAs() apiv1.Provider {
	if tc.provider != apiv1.Provider_PROVIDER_UNSPECIFIED {
		return tc.provider
	}
	return apiv1.Provider_PROVIDER_GOOGLE
}

// fetches reports whether checking the case's token needs its provider's keys: a token refused before its signature is
// checked costs the provider no fetch.
func (tc checkCase) fetches() bool {
	return !errors.Is(tc.want, idtoken.ErrNotOffered) && !errors.Is(tc.want, idtoken.ErrMalformed)
}

// checkCases are a token that passes, tokens at the edges of the time checks, and a token failing each check.
var checkCases = []checkCase{
	{name: "a token that passes"},
	{name: "expired within the clock skew", change: map[string]any{"exp": -idtoken.Leeway + time.Second}},
	{name: "issued ahead within the clock skew", change: map[string]any{"iat": idtoken.Leeway - time.Second}},
	{name: "valid soon, within the clock skew", change: map[string]any{"nbf": idtoken.Leeway - time.Second}},
	{name: "a provider the server does not offer", provider: apiv1.Provider_PROVIDER_APPLE, want: idtoken.ErrNotOffered},
	{name: "not a JWT", token: "not.a.jwt", want: idtoken.ErrMalformed},
	{name: "signed with HMAC over the public key", alg: jose.HS256, key: k1.N.Bytes(), want: idtoken.ErrMalformed},
	{name: "a key the provider does not publish", kid: "k9", want: idtoken.ErrUnknownKey},
	{name: "signed by another key", key: forged, want: idtoken.ErrSignature},
	{name: "another issuer", change: map[string]any{"iss": "https://accounts.example.com"}, want: idtoken.ErrIssuer},
	{name: "another app", change: map[string]any{"aud": "client-2.apps.googleusercontent.com"}, want: idtoken.ErrAudience},
	{name: "no audience", change: map[string]any{"aud": nil}, want: idtoken.ErrAudience},
	{name: "not valid yet", change: map[string]any{"nbf": idtoken.Leeway + time.Second}, want: idtoken.ErrNotYetValid},
	{name: "expired", change: map[string]any{"exp": -idtoken.Leeway - time.Second}, want: idtoken.ErrExpired},
	{name: "no expiry", change: map[string]any{"exp": nil}, want: idtoken.ErrExpired},
	{name: "issued ahead", change: map[string]any{"iat": idtoken.Leeway + time.Second}, want: idtoken.ErrIssuedAt},
	{name: "issued over MaxAge ago", change: map[string]any{"iat": -idtoken.MaxAge - time.Second}, want: idtoken.ErrIssuedAt},
	{name: "no issue time", change: map[string]any{"iat": nil}, want: idtoken.ErrIssuedAt},
	{name: "another device's nonce", change: map[string]any{"nonce": digest.Sum(digest.SignInNonce, "another")},
		want: idtoken.ErrNonce},
	{name: "the nonce itself, not its digest", change: map[string]any{"nonce": nonce}, want: idtoken.ErrNonce},
	{name: "no nonce", change: map[string]any{"nonce": nil}, want: idtoken.ErrNonce},
	{name: "no account", change: map[string]any{"sub": nil}, want: idtoken.ErrSubject},
}

// newChecker is a server offering Google and the dev provider, whose Google keys are answered by exchanges, logging to t.
func newChecker(t *testing.T, exchanges ...httpstub.Exchange) *idtoken.Checker {
	return idtoken.New(config.Identity{Google: []string{client}, DevKey: sensitive.NewSecret(logtest.Sentinel)},
		time.Time{}, httpstub.New(t, exchanges...), logging.New(logtest.New(t)))
}

// Every check refuses a token that fails it, each case in its own bubble with keys of its own, as Unauthenticated
// whose text, all the client reads, is the check's own: it says which check failed, and quotes neither the token nor
// what go-jose said. A token that passes names its account, its nonce claim, and how long that nonce must stay taken.
func TestEveryCheckRefusesATokenThatFailsIt(t *testing.T) {
	t.Parallel()
	for _, tc := range checkCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var keys []httpstub.Exchange
				if tc.fetches() {
					keys = append(keys, published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1})))
				}
				now := time.Now()
				token, claims, err := tc.signed(now)
				if err != nil {
					t.Fatal(err)
				}
				who, err := newChecker(t, keys...).Check(t.Context(), tc.sentAs(), sensitive.NewSecret(token), sensitive.NewSecret(nonce), now)
				if !errors.Is(err, tc.want) {
					t.Fatalf("Check = %v, want %v", err, tc.want)
				}
				if tc.want != nil {
					if want := connect.NewError(connect.CodeUnauthenticated, tc.want); connect.CodeOf(err) !=
						connect.CodeUnauthenticated || err.Error() != want.Error() {
						t.Errorf("Check = %v (%s), want %v", err, connect.CodeOf(err), want)
					}
					if form, holds := logtest.Holds(err.Error()); holds {
						t.Errorf("the error quotes the token, %s: %v", form, err)
					}
					return
				}
				exp := time.Unix(claims["exp"].(int64), 0).Add(idtoken.Leeway)
				if aged := time.Unix(claims["iat"].(int64), 0).Add(idtoken.MaxAge); aged.Before(exp) {
					exp = aged
				}
				if want := (idtoken.Identity{Subject: logtest.Sentinel, Nonce: claims["nonce"].(string), Until: exp}); who != want {
					t.Errorf("Check = %+v, want %+v", who, want)
				}
			})
		})
	}
}

// A token's email is the identity's when its provider says it verified it, in Google's form (a bool) or Apple's (a
// string), and no email otherwise.
func TestAnIdentityCarriesTheEmailItsProviderVerified(t *testing.T) {
	t.Parallel()
	const address = "Ana@Example.com"
	for name, tc := range map[string]struct {
		verified any // nil leaves the claim out
		want     string
	}{
		"verified, as Google writes it":   {true, address},
		"verified, as Apple writes it":    {"true", address},
		"unverified, as Google writes it": {false, ""},
		"unverified, as Apple writes it":  {"false", ""},
		"with no word on whether it was":  {nil, ""},
		"with a claim in neither form":    {"yes", ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				keys := published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1}))
				change := map[string]any{"email": address, "email_verified": tc.verified}
				token, _, err := checkCase{change: change}.signed(time.Now())
				if err != nil {
					t.Fatal(err)
				}
				who, err := newChecker(t, keys).Check(t.Context(), apiv1.Provider_PROVIDER_GOOGLE,
					sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now())
				if err != nil || who.Email != tc.want {
					t.Errorf("Check = %+v, %v; want the email %q", who, err, tc.want)
				}
			})
		})
	}
}

// An identity holds until its Until, and refuses at a later clock reading as Check refuses an expired token:
// Unauthenticated, saying the token has expired.
func TestAnIdentityIsRefusedOncePastItsTime(t *testing.T) {
	t.Parallel()
	until := time.Date(2026, 11, 9, 12, 0, 0, 0, time.UTC)
	who := idtoken.Identity{Subject: logtest.Sentinel, Nonce: nonce, Until: until}
	if err := who.ValidAt(until); err != nil {
		t.Errorf("ValidAt(Until) = %v, want nil", err)
	}
	err := who.ValidAt(until.Add(time.Nanosecond))
	if want := connect.NewError(connect.CodeUnauthenticated, idtoken.ErrExpired); !errors.Is(err, idtoken.ErrExpired) ||
		connect.CodeOf(err) != connect.CodeUnauthenticated || err.Error() != want.Error() {
		t.Errorf("ValidAt(after Until) = %v, want %v", err, want)
	}
}

// A refusal of go-jose's that Check does not expect, which a later go-jose may word with what the token said, reaches
// the client as ErrMalformed, and none of go-jose's text with it.
func TestAnUnexpectedClaimsRefusalIsMalformed(t *testing.T) {
	t.Parallel()
	for _, refused := range []error{jwt.ErrInvalidID, fmt.Errorf("%w: %s", jwt.ErrInvalidClaims, logtest.Sentinel)} {
		err := idtoken.Refusal(refused)
		if want := connect.NewError(connect.CodeUnauthenticated, idtoken.ErrMalformed); !errors.Is(err,
			idtoken.ErrMalformed) || connect.CodeOf(err) != connect.CodeUnauthenticated || err.Error() != want.Error() {
			t.Errorf("Refusal(%v) = %v, want %v", refused, err, want)
		}
	}
}

// Checks one after another share their provider's keys: every case's token, checked at one instant, costs one fetch,
// which the stub answers once and would fail a second.
func TestOneFetchServesEveryCheck(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		shared := newChecker(t, published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1})))
		now := time.Now()
		for _, tc := range checkCases {
			token, _, err := tc.signed(now)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := shared.Check(t.Context(), tc.sentAs(), sensitive.NewSecret(token), sensitive.NewSecret(nonce), now); !errors.Is(err, tc.want) {
				t.Errorf("%s: Check = %v, want %v", tc.name, err, tc.want)
			}
		}
	})
}

// The dev provider checks its tokens as the others do, with the key the configuration names, DevSignIn's among them,
// and only a server configured with one offers it, as Offered says.
func TestTheDevProviderPassesOnlyTokensSignedWithItsKey(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dev := idtoken.New(config.Identity{DevKey: sensitive.NewSecret(logtest.Sentinel)}, time.Time{},
			httpstub.New(t), logging.New(logtest.New(t)))
		token, err := idtoken.SignDev([]byte(logtest.Sentinel), "agent-1", nonce, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if who, err := dev.Check(t.Context(), apiv1.Provider_PROVIDER_DEV, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now()); err != nil || who.Subject != "agent-1" {
			t.Errorf("a dev token = %+v, %v; want agent-1", who, err)
		}
		req, err := idtoken.DevSignIn([]byte(logtest.Sentinel), "agent-2")
		if err != nil {
			t.Fatal(err)
		}
		if who, err := dev.Check(t.Context(), req.GetProvider(), sensitive.NewSecret(req.GetIdToken()),
			sensitive.NewSecret(req.GetNonce()), time.Now()); err != nil || who.Subject != "agent-2" {
			t.Errorf("DevSignIn's sign-in = %+v, %v; want agent-2's", who, err)
		}
		other, err := idtoken.SignDev([]byte(strings.Repeat("k", config.DevKeyBytesMin)), "agent-1", nonce, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := dev.Check(t.Context(), apiv1.Provider_PROVIDER_DEV, sensitive.NewSecret(other), sensitive.NewSecret(nonce), time.Now()); !errors.Is(err, idtoken.ErrSignature) {
			t.Errorf("a dev token signed with another key = %v, want %v", err, idtoken.ErrSignature)
		}
		if _, err := dev.Check(t.Context(), apiv1.Provider_PROVIDER_GOOGLE, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now()); !errors.Is(err, idtoken.ErrNotOffered) {
			t.Errorf("a dev token as Google's = %v, want %v", err, idtoken.ErrNotOffered)
		}
		production := idtoken.New(config.Identity{Google: []string{client}}, time.Time{}, httpstub.New(t),
			logging.New(logtest.New(t)))
		if got := dev.Offered(); !slices.Equal(got, []apiv1.Provider{apiv1.Provider_PROVIDER_DEV}) {
			t.Errorf("with a dev key alone, Offered = %v, want the dev provider", got)
		}
		if got := production.Offered(); !slices.Equal(got, []apiv1.Provider{apiv1.Provider_PROVIDER_GOOGLE}) {
			t.Errorf("with Google alone, Offered = %v, want Google", got)
		}
		if _, err := production.Check(t.Context(), apiv1.Provider_PROVIDER_DEV, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now()); !errors.Is(err, idtoken.ErrNotOffered) {
			t.Errorf("a dev token where no dev key is configured = %v, want %v", err, idtoken.ErrNotOffered)
		}
		if _, err := production.Check(t.Context(), apiv1.Provider_PROVIDER_GOOGLE, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now()); !errors.Is(err, idtoken.ErrMalformed) {
			t.Errorf("a dev token sent as Google's = %v, want %v", err, idtoken.ErrMalformed)
		}
	})
}

// A server restored from its backup refuses every token issued before the restore, or within the clock skew after it,
// since the lost host may have taken its nonce after the last copy; a token issued later passes, and a server never
// restored refuses none for it.
func TestARestoredServerRefusesTokensIssuedBeforeItsRestore(t *testing.T) {
	t.Parallel()
	restored := time.Date(2026, 11, 4, 12, 0, 0, 0, time.UTC)
	for name, tc := range map[string]struct {
		issued   time.Duration // after the restore
		restored bool
		want     error
	}{
		"issued before the restore":                     {-time.Minute, true, idtoken.ErrIssuedAt},
		"issued at the restore":                         {0, true, idtoken.ErrIssuedAt},
		"issued within the clock skew after it":         {idtoken.Leeway, true, idtoken.ErrIssuedAt},
		"issued after it, past the clock skew":          {idtoken.Leeway + time.Second, true, nil},
		"issued as long ago on a server never restored": {-time.Minute, false, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				floor := time.Time{}
				if tc.restored {
					floor = restored
				}
				dev := idtoken.New(config.Identity{DevKey: sensitive.NewSecret(logtest.Sentinel)}, floor,
					httpstub.New(t), logging.New(logtest.New(t)))
				issued := restored.Add(tc.issued)
				token, err := idtoken.SignDev([]byte(logtest.Sentinel), "agent-1", nonce, issued)
				if err != nil {
					t.Fatal(err)
				}
				_, err = dev.Check(t.Context(), apiv1.Provider_PROVIDER_DEV, sensitive.NewSecret(token),
					sensitive.NewSecret(nonce), issued.Add(time.Minute))
				if !errors.Is(err, tc.want) {
					t.Errorf("Check = %v, want %v", err, tc.want)
				}
			})
		})
	}
}

// The keys are fetched again once they are no longer fresh (KeysFresh), or when a token names a key they lack, but at
// most once each RefetchAfter: tokens naming made-up keys cost the provider one fetch each RefetchAfter. A fetch that
// fails leaves no keys fresh, so a check answers ErrUnavailable until a later fetch succeeds, and the log says why
// without the URL.
func TestTheKeysAreFetchedWhenStaleOrMissingAKeyButNotMoreOften(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		checker := idtoken.New(config.Identity{Google: []string{client}}, time.Time{}, httpstub.New(t,
			published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1})),
			published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1, "k2": k2})),
			published(http.StatusServiceUnavailable, httpstub.Body(logtest.Sentinel)),
			published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k2": k2})),
		), logging.New(log))
		check := func(kid string, key *rsa.PrivateKey) error {
			token, err := sign(jose.RS256, key, kid, good())
			if err != nil {
				return err
			}
			_, err = checker.Check(t.Context(), apiv1.Provider_PROVIDER_GOOGLE, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now())
			return err
		}
		for _, step := range []struct {
			after time.Duration
			kid   string
			key   *rsa.PrivateKey
			want  error
		}{
			{0, "k1", k1, nil},                                                        // the first fetch
			{0, "k2", k2, idtoken.ErrUnknownKey},                                      // fetched under RefetchAfter ago
			{idtoken.RefetchAfter, "k2", k2, nil},                                     // the second fetch
			{0, "k9", forged, idtoken.ErrUnknownKey},                                  // fetched under RefetchAfter ago
			{idtoken.RefetchAfter - time.Second, "k9", forged, idtoken.ErrUnknownKey}, // still
			{idtoken.KeysFresh, "k1", k1, idtoken.ErrUnavailable},                     // stale; the third fetch fails
			{0, "k1", k1, idtoken.ErrUnavailable},                                     // tried under RefetchAfter ago
			{idtoken.RefetchAfter, "k1", k1, idtoken.ErrUnknownKey},                   // the fourth fetch: k1 is gone
			{0, "k2", k2, nil},
		} {
			time.Sleep(step.after)
			if err := check(step.kid, step.key); !errors.Is(err, step.want) {
				t.Errorf("after %v, a token under %s = %v, want %v", step.after, step.kid, err, step.want)
			}
		}
		logtest.Clean(t, log, `"msg":"provider keys out of reach","provider":"PROVIDER_GOOGLE","err":"the key set answered 503"`)
		if strings.Contains(log.String(), "googleapis") {
			t.Errorf("the log holds the URL:\n%s", log)
		}
	})
}

// Any key set that is not one leaves the provider unavailable: a check never passes on keys it could not read.
func TestAKeySetThatIsNotOneLeavesTheProviderUnavailable(t *testing.T) {
	t.Parallel()
	ec := `{"keys":[{"kty":"EC","crv":"P-256","kid":"k1","x":"MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4",` +
		`"y":"4Etl6SRW2YiLUrN5vfvVHuhp7x8PxltmWWlbbM4IFyM"}]}`
	for name, answer := range map[string]httpstub.Exchange{
		"not found":       published(http.StatusNotFound, nil),
		"not JSON":        published(http.StatusOK, httpstub.Body("<html>"+logtest.Sentinel)),
		"no RSA key":      published(http.StatusOK, httpstub.Body(ec)),
		"keys for no use": published(http.StatusOK, httpstub.Body(`{"keys":[]}`)),
		"over the size bound": published(http.StatusOK,
			httpstub.Body(`{"keys":[],"x":"`+strings.Repeat("x", idtoken.KeysBytesMax)+`"}`)),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := logtest.New(t)
				checker := idtoken.New(config.Identity{Google: []string{client}}, time.Time{}, httpstub.New(t, answer),
					logging.New(log))
				token, err := sign(jose.RS256, k1, "k1", good())
				if err != nil {
					t.Fatal(err)
				}
				if _, err := checker.Check(t.Context(), apiv1.Provider_PROVIDER_GOOGLE, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now()); !errors.Is(err, idtoken.ErrUnavailable) {
					t.Errorf("Check = %v, want %v", err, idtoken.ErrUnavailable)
				}
				logtest.Clean(t, log, `"msg":"provider keys out of reach"`)
			})
		})
	}
}

// Sign-ins that need the keys at once share one fetch: the others wait for it rather than fetch beside it.
func TestSignInsAtOnceShareOneFetch(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checker := idtoken.New(config.Identity{Google: []string{client}}, time.Time{},
			httpstub.New(t, published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1}))),
			logging.New(logtest.New(t)))
		token, err := sign(jose.RS256, k1, "k1", good())
		if err != nil {
			t.Fatal(err)
		}
		var checks sync.WaitGroup
		for range 8 {
			checks.Go(func() {
				if _, err := checker.Check(t.Context(), apiv1.Provider_PROVIDER_GOOGLE, sensitive.NewSecret(token), sensitive.NewSecret(nonce), time.Now()); err != nil {
					t.Errorf("Check = %v", err)
				}
			})
		}
		checks.Wait()
	})
}
