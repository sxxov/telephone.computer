package idtoken_test

import (
	"crypto/rsa"
	"errors"
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-jose/go-jose/v4"

	"telephone.computer/server/config"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
)

// The Play push subscription's audience and the service account it pushes as.
const (
	pushAudience = "https://staging.telephone.test/webhooks/google"
	pushAccount  = "rtdn-push@telephone-test.iam.gserviceaccount.com"
)

// pushClaims are the claims of a Pub/Sub push token that passes, issued now, as Google documents them.
func pushClaims(now time.Time) map[string]any {
	return map[string]any{
		"iss": "https://accounts.google.com", "aud": pushAudience, "azp": "1078456321", "sub": "1078456321",
		"email": pushAccount, "email_verified": true, "iat": now.Unix(), "exp": now.Add(time.Hour).Unix(),
	}
}

// A push passes only with Pub/Sub's token for the subscription: Google's signature, issuer, audience and times, as a
// sign-in token's, and the subscription's verified service account.
func TestPushesPassOnlyWithPubSubsTokenForTheSubscription(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		change map[string]any // over pushClaims; nil deletes one, and a time.Duration is that long after the check
		key    *rsa.PrivateKey
		header string // instead of a bearer of the signed token
		want   error
	}{
		"a push that passes":    {},
		"no bearer":             {header: "Basic dXNlcjpwYXNz", want: idtoken.ErrMalformed},
		"not a JWT":             {header: "Bearer not.a.jwt", want: idtoken.ErrMalformed},
		"signed by another key": {key: forged, want: idtoken.ErrSignature},
		"another issuer":        {change: map[string]any{"iss": "https://accounts.example.com"}, want: idtoken.ErrIssuer},
		"another subscription":  {change: map[string]any{"aud": "https://elsewhere.test/push"}, want: idtoken.ErrAudience},
		"expired":               {change: map[string]any{"exp": -time.Hour}, want: idtoken.ErrExpired},
		"no expiry":             {change: map[string]any{"exp": nil}, want: idtoken.ErrExpired},
		"no issue time":         {change: map[string]any{"iat": nil}, want: idtoken.ErrIssuedAt},
		"another service account": {
			change: map[string]any{"email": "else@telephone-test.iam.gserviceaccount.com"}, want: idtoken.ErrPushAccount,
		},
		"an email Google has not verified": {change: map[string]any{"email_verified": false}, want: idtoken.ErrPushAccount},
		"no email":                         {change: map[string]any{"email": nil}, want: idtoken.ErrPushAccount},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				now := time.Now()
				claims := pushClaims(now)
				for k, v := range tc.change {
					if d, ok := v.(time.Duration); ok {
						v = now.Add(d).Unix()
					}
					if claims[k] = v; v == nil {
						delete(claims, k)
					}
				}
				key := k1
				if tc.key != nil {
					key = tc.key
				}
				token, err := sign(jose.RS256, key, "k1", claims)
				if err != nil {
					t.Fatal(err)
				}
				header := "Bearer " + token
				if tc.header != "" {
					header = tc.header
				}
				var keys []httpstub.Exchange
				if !errors.Is(tc.want, idtoken.ErrMalformed) {
					keys = append(keys, published(http.StatusOK, keySet(map[string]*rsa.PrivateKey{"k1": k1})))
				}
				pushes := idtoken.NewPushes(config.Play{PushAudience: pushAudience, PushAccount: pushAccount},
					httpstub.New(t, keys...), logging.New(logtest.New(t)))
				if err := pushes.Check(t.Context(), header, now); !errors.Is(err, tc.want) {
					t.Errorf("Check = %v, want %v", err, tc.want)
				}
			})
		})
	}
}
