package google_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/server/google"
	googleapi "telephone.computer/shared/google"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

const (
	email = "tokens@telephone-test.iam.gserviceaccount.com"
	scope = "https://www.googleapis.com/auth/androidpublisher"
)

// key is the service account's RSA key, and keyPEM it as server/config holds it: PKCS #8 PEM.
var (
	key    = requireKey(rsa.GenerateKey(rand.Reader, 2048))
	keyPEM = encodePEM(key)
)

func requireKey[K any](key K, err error) K {
	if err != nil {
		panic(err)
	}
	return key
}

func encodePEM(key any) string {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		panic(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

// Every test here runs in a synctest bubble, even one that never moves the clock. Signing an assertion builds
// go-jose's process-wide JSON encoder cache, which hands a sync.WaitGroup created by its first caller to concurrent
// ones. In Go 1.27.1, WaitGroup.Wait outside any bubble on a WaitGroup a bubble added to dereferences a nil bubble
// (sync/waitgroup.go:174, runtime/synctest.go:451), so a parallel test outside a bubble crashes now and then. A Wait
// from another bubble is safe. Unbubble a test only once the Go toolchain fixes that.

// newTokens returns the service account's Tokens for scope, over a strict stub of the token endpoint answering
// exchanges.
func newTokens(t *testing.T, exchanges ...stub.Exchange) *google.Tokens {
	account := config.ServiceAccount{Email: email, Key: sensitive.NewSecret(keyPEM)}
	return google.New(account, scope, stub.New(t, exchanges...))
}

// answerAny answers status and body to any exchange, as the token endpoint.
func answerAny(status int, body string) stub.Exchange {
	return stub.Expect(http.MethodPost, googleapi.TokenURI, func(http.Header, []byte) error { return nil },
		stub.Response{Status: status, Body: stub.Body(body)})
}

// answerGrant returns the token endpoint's exchange as Google documents it: it takes only a JWT-bearer assertion the
// account's key signed, issued by the account to the endpoint, asking for scope, issued within the last minute and
// valid for an hour; and answers with access, valid for expiresIn seconds.
func answerGrant(access string, expiresIn int64) stub.Exchange {
	return stub.Expect(http.MethodPost, googleapi.TokenURI, func(header http.Header, body []byte) error {
		form, err := url.ParseQuery(string(body))
		if err != nil || form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:jwt-bearer" ||
			header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			return fmt.Errorf("not a JWT-bearer grant: %s, %v", body, err)
		}
		signed, err := jwt.ParseSigned(form.Get("assertion"), []jose.SignatureAlgorithm{jose.RS256})
		if err != nil {
			return err
		}
		var claims jwt.Claims
		var asked struct {
			Scope string `json:"scope"`
		}
		if err := signed.Claims(&key.PublicKey, &claims, &asked); err != nil {
			return err
		}
		if claims.IssuedAt == nil || claims.Expiry == nil {
			return fmt.Errorf("the assertion claims no issue time or expiry: %+v", claims)
		}
		if since := time.Since(claims.IssuedAt.Time()); claims.Issuer != email || len(claims.Audience) != 1 ||
			claims.Audience[0] != googleapi.TokenURI || asked.Scope != scope || since < 0 || since > time.Minute ||
			claims.Expiry.Time().Sub(claims.IssuedAt.Time()) != time.Hour {
			return fmt.Errorf("the assertion claims %+v and %+v", claims, asked)
		}
		return nil
	}, stub.Response{Status: http.StatusOK, Body: stub.Body(fmt.Sprintf(
		`{"access_token":%q,"expires_in":%d,"token_type":"Bearer"}`, access, expiresIn))})
}

// fetchHeld fetches the token FetchToken gives, failing the test on an error.
func fetchHeld(t *testing.T, tokens *google.Tokens) string {
	token, err := tokens.FetchToken(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return sensitive.RevealSecret(token)
}

// A token is held until a minute before it ends, and an hour at most: calls meanwhile take it without an exchange,
// and the first call after exchanges anew. A lifetime too long for a time.Duration is held for the hour.
func TestATokenIsHeldUntilAMinuteBeforeItEnds(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		expiresIn int64
		held      time.Duration
	}{
		"Google's hour":        {3599, 3599*time.Second - time.Minute},
		"a lifetime of 1<<62s": {1 << 62, 59 * time.Minute},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				tokens := newTokens(t, answerGrant("ya29.first", tc.expiresIn), answerGrant("ya29.second", tc.expiresIn))
				var got []string
				for _, wait := range []time.Duration{0, tc.held - time.Second, time.Second} {
					time.Sleep(wait)
					got = append(got, fetchHeld(t, tokens))
				}
				if want := []string{"ya29.first", "ya29.first", "ya29.second"}; fmt.Sprint(got) != fmt.Sprint(want) {
					t.Errorf("Token gave %q; want %q", got, want)
				}
			})
		})
	}
}

// Calls at once, as webhooks, rechecks and doorbells make them, wait for one exchange between them.
func TestCallsAtOnceShareOneExchange(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const calls = 8
		tokens := newTokens(t, answerGrant("ya29.shared", 3599))
		var wg sync.WaitGroup
		got := make([]string, calls)
		for i := range calls {
			wg.Go(func() { got[i] = fetchHeld(t, tokens) })
		}
		wg.Wait()
		for i, token := range got {
			if token != "ya29.shared" {
				t.Errorf("call %d got %q; want the one token exchanged", i, token)
			}
		}
	})
}

// Forget drops the token held, after a call it paid for was refused, so the next call exchanges once more.
func TestForgetMakesTheNextCallExchangeOnceMore(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		tokens := newTokens(t, answerGrant("ya29.revoked", 3599), answerGrant("ya29.new", 3599))
		first := fetchHeld(t, tokens)
		tokens.Forget()
		if second, third := fetchHeld(t, tokens), fetchHeld(t, tokens); first != "ya29.revoked" || second != "ya29.new" ||
			third != "ya29.new" {
			t.Errorf("Token gave %q, then after Forget %q and %q; want ya29.revoked, then ya29.new twice", first,
				second, third)
		}
	})
}

// An answer is refused whole unless it is a 200 of at most 64 KiB that decodes, holding a token of printable ASCII and
// a lifetime over a minute; the refusal names the status alone, quoting nothing of the answer, and holds no token, so
// the next call exchanges anew. A key that does not sign is refused before any exchange, quoting nothing of it.
func TestAnAnswerWithoutATokenToHoldIsRefusedWhole(t *testing.T) {
	t.Parallel()
	marked := `"ya29.` + sink.Sentinel + `"`
	for name, tc := range map[string]struct {
		key       string
		exchanges []stub.Exchange
	}{
		"a refused grant": {exchanges: []stub.Exchange{
			answerAny(http.StatusBadRequest, `{"access_token":`+marked+`,"expires_in":3599}`)}},
		"Google down":       {exchanges: []stub.Exchange{answerAny(http.StatusServiceUnavailable, sink.Sentinel)}},
		"not JSON":          {exchanges: []stub.Exchange{answerAny(http.StatusOK, sink.Sentinel)}},
		"no token":          {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"expires_in":3599,"note":"`+sink.Sentinel+`"}`)}},
		"an empty token":    {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":"","expires_in":3599}`)}},
		"a token's space":   {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":"ya29 `+sink.Sentinel+`","expires_in":3599}`)}},
		"a token's newline": {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":"ya29.`+sink.Sentinel+`\r\nX: y","expires_in":3599}`)}},
		"a token's DEL":     {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":"ya29.`+sink.Sentinel+`\u007f","expires_in":3599}`)}},
		"a token past ASCII": {exchanges: []stub.Exchange{
			answerAny(http.StatusOK, `{"access_token":"ya29.`+sink.Sentinel+`é","expires_in":3599}`)}},
		"no lifetime":         {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":`+marked+`}`)}},
		"a lifetime of 60s":   {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":`+marked+`,"expires_in":60}`)}},
		"a negative lifetime": {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":`+marked+`,"expires_in":-3599}`)}},
		"a lifetime past int64": {exchanges: []stub.Exchange{
			answerAny(http.StatusOK, `{"access_token":`+marked+`,"expires_in":1e30}`)}},
		"an answer over 64 KiB": {exchanges: []stub.Exchange{answerAny(http.StatusOK, `{"access_token":`+marked+
			`,"expires_in":3599,"pad":"`+strings.Repeat("a", 64<<10)+`"}`)}},
		"a key that is not PEM": {key: sink.Sentinel},
		"a key that is not RSA": {key: encodePEM(requireKey(ecdsa.GenerateKey(elliptic.P256(), rand.Reader)))},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				exchanges := tc.exchanges
				if tc.key == "" {
					exchanges = append(exchanges, answerGrant("ya29.next", 3599))
				}
				account := config.ServiceAccount{Email: email, Key: sensitive.NewSecret(keyPEM)}
				if tc.key != "" {
					account.Key = sensitive.NewSecret(tc.key)
				}
				tokens := google.New(account, scope, stub.New(t, exchanges...))
				token, err := tokens.FetchToken(t.Context())
				if err == nil || token.CountBytes() != 0 {
					t.Fatalf("Token = %d bytes, %v; want a refusal", token.CountBytes(), err)
				}
				if form, holds := sink.FindSentinel(err.Error()); holds ||
					strings.Contains(err.Error(), "PRIVATE KEY") {
					t.Errorf("the refusal quotes the answer or the key, %s: %v", form, err)
				}
				if tc.key == "" {
					if next := fetchHeld(t, tokens); next != "ya29.next" {
						t.Errorf("the next call gave %q; want a new exchange's ya29.next", next)
					}
				}
			})
		})
	}
}

// Printing Tokens after an exchange, in any of fmt's forms or as JSON, shows neither the token it holds nor any part of
// the key's PEM.
func TestPrintingTokensShowsNoCredential(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		tokens := newTokens(t, answerGrant("ya29."+sink.Sentinel, 3599))
		fetchHeld(t, tokens)
		// Tokens has no exported field, so it is marshalled as a field of a value that holds it, as a log
		// attribute's would.
		encoded, err := json.Marshal(struct{ Tokens *google.Tokens }{tokens})
		if err != nil {
			t.Fatal(err)
		}
		for _, printed := range []string{
			fmt.Sprintf("%v", tokens), fmt.Sprintf("%+v", tokens), fmt.Sprintf("%#v", tokens), string(encoded),
		} {
			if form, holds := sink.FindSentinel(printed); holds {
				t.Errorf("printing Tokens shows the token, %s: %s", form, printed)
			}
			for line := range strings.Lines(keyPEM) {
				if strings.Contains(printed, strings.TrimSpace(line)) {
					t.Errorf("printing Tokens shows the key's PEM line %q: %s", line, printed)
				}
			}
		}
	})
}
