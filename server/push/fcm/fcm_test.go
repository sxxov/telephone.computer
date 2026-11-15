package fcm_test

import (
	"context"
	"crypto/rsa"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/push/fcm"
	"telephone.computer/server/push/fcm/fcmtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

const (
	tokenURI = fcmtest.TokenURI
	sendURL  = fcmtest.SendURL
	account  = "doorbells@" + fcmtest.Project + ".iam.gserviceaccount.com"
)

// sender is a Sender for a service account holding a new RSA key, reaching Google through exchanges, each given the
// key's public half, which the token endpoint checks an assertion with.
func sender(t *testing.T, exchanges ...func(*rsa.PublicKey) httpstub.Exchange) (*fcm.Sender, *http.Client) {
	cfg, pub := fcmtest.Config(t)
	stubbed := make([]httpstub.Exchange, 0, len(exchanges))
	for _, e := range exchanges {
		stubbed = append(stubbed, e(pub))
	}
	client := httpstub.New(t, stubbed...)
	s, err := fcm.New(cfg, client)
	if err != nil {
		t.Fatal(err)
	}
	return s, client
}

// granted is the token endpoint's exchange: it takes only a JWT-bearer assertion that the service account's key
// signed, issued by the account to the endpoint for an hour, asking for FCM's scope alone; and answers with access,
// valid for lifetime.
func granted(access string, lifetime time.Duration) func(*rsa.PublicKey) httpstub.Exchange {
	return func(pub *rsa.PublicKey) httpstub.Exchange {
		return httpstub.Checked(http.MethodPost, tokenURI, func(_ http.Header, body []byte) error {
			form, err := url.ParseQuery(string(body))
			if err != nil || form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:jwt-bearer" {
				return fmt.Errorf("not a JWT-bearer grant: %s, %v", body, err)
			}
			signed, err := jwt.ParseSigned(form.Get("assertion"), []jose.SignatureAlgorithm{jose.RS256})
			if err != nil {
				return err
			}
			var claims jwt.Claims
			var scope struct {
				Scope string `json:"scope"`
			}
			if err := signed.Claims(pub, &claims, &scope); err != nil {
				return err
			}
			if claims.IssuedAt == nil || claims.Expiry == nil {
				return fmt.Errorf("the assertion claims no issue time or expiry: %+v", claims)
			}
			if since := time.Since(claims.IssuedAt.Time()); claims.Issuer != account || len(claims.Audience) != 1 ||
				claims.Audience[0] != tokenURI || scope.Scope != fcm.Scope || since < 0 || since > time.Minute ||
				claims.Expiry.Time().Sub(claims.IssuedAt.Time()) != time.Hour {
				return fmt.Errorf("the assertion claims %+v and %+v", claims, scope)
			}
			return nil
		}, httpstub.Response{Status: http.StatusOK, Body: httpstub.Body(fmt.Sprintf(
			`{"access_token":%q,"expires_in":%d,"token_type":"Bearer"}`, access, int(lifetime.Seconds())))})
	}
}

// sent is a send of a doorbell naming login "abc" to token, answered with status and body.
func sent(token string, status int, body string) func(*rsa.PublicKey) httpstub.Exchange {
	// Doorbell{login: "abc"} in its binary form is 0a 03 61 62 63, "CgNhYmM" in unpadded base64url.
	return func(*rsa.PublicKey) httpstub.Exchange {
		return httpstub.Post(sendURL, `{"message":{"token":"`+token+`","data":{"doorbell":"CgNhYmM"},`+
			`"android":{"priority":"HIGH","collapse_key":"abc"}}}`, httpstub.Response{Status: status, Body: httpstub.Body(body)})
	}
}

const delivered = fcmtest.Delivered

// A send rings the token with the doorbell alone, under its collapse key, at high priority, as the service account:
// one token exchange serves every send until shortly before the token expires, when the next send exchanges anew.
func TestSendRingsTheTokenAsTheServiceAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s, client := sender(t, granted("ya29.first", time.Hour), sent("tok-1", http.StatusOK, delivered),
			sent("tok-2", http.StatusOK, delivered), granted("ya29.second", time.Hour),
			sent("tok-1", http.StatusOK, delivered))
		bell := &apiv1.Doorbell{Login: "abc"}
		for _, step := range []struct {
			wait  time.Duration
			token string
		}{{0, "tok-1"}, {55*time.Minute - time.Second, "tok-2"}, {time.Second, "tok-1"}} {
			time.Sleep(step.wait)
			if err := s.Send(t.Context(), step.token, "abc", bell); err != nil {
				t.Fatalf("after %v more, Send = %v", step.wait, err)
			}
		}
		var auth []string
		for _, req := range httpstub.SentTo(client) {
			if req.URL == sendURL {
				auth = append(auth, req.Authorization)
			}
		}
		if want := []string{"Bearer ya29.first", "Bearer ya29.first", "Bearer ya29.second"}; !slices.Equal(auth, want) {
			t.Errorf("the sends carried %q, want %q", auth, want)
		}
	})
}

// gone is FCM's answer of a 400 whose BadRequest detail names fields, holding the sentinel in its message.
func gone(fields ...string) string {
	violations := ""
	for i, f := range fields {
		if i > 0 {
			violations += ","
		}
		violations += `{"field":"` + f + `","description":"Invalid registration token"}`
	}
	return `{"error":{"code":400,"message":"` + logtest.Sentinel + `","status":"INVALID_ARGUMENT","details":[` +
		`{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"INVALID_ARGUMENT"},` +
		`{"@type":"type.googleapis.com/google.rpc.BadRequest","fieldViolations":[` + violations + `]}]}}`
}

// A 404, or a 400 that names the token alone, says no install takes it. Any other refusal is our request's or
// Google's fault, which the work that sent it retries, so it is no ErrGone: one payload bug never drops every
// doorbell. No error quotes the answer.
func TestASendTellsATokenNoInstallTakesFromARefusal(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		status int
		body   string
		gone   bool
	}{
		"unregistered": {http.StatusNotFound, `{"error":{"code":404,"message":"` + logtest.Sentinel +
			`","status":"NOT_FOUND","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError",` +
			`"errorCode":"UNREGISTERED"}]}}`, true},
		"a token FCM never issued":        {http.StatusBadRequest, gone("message.token"), true},
		"a payload FCM refuses":           {http.StatusBadRequest, gone("message.android.collapse_key"), false},
		"the token and the payload":       {http.StatusBadRequest, gone("message.token", "message.data"), false},
		"a 400 that names no field":       {http.StatusBadRequest, `{"error":{"message":"` + logtest.Sentinel + `"}}`, false},
		"a quota exceeded":                {http.StatusTooManyRequests, logtest.Sentinel, false},
		"FCM down":                        {http.StatusServiceUnavailable, logtest.Sentinel, false},
		"a sender FCM does not authorize": {http.StatusForbidden, logtest.Sentinel, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _ := sender(t, granted("ya29.a", time.Hour), sent("tok-1", tc.status, tc.body))
			err := s.Send(t.Context(), "tok-1", "abc", &apiv1.Doorbell{Login: "abc"})
			if err == nil || errors.Is(err, fcm.ErrGone) != tc.gone {
				t.Fatalf("Send = %v, want an error that is ErrGone: %t", err, tc.gone)
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the error quotes the answer, %s: %v", form, err)
			}
		})
	}
}

// A send FCM refuses as unauthorized drops the access token, so the next send exchanges for a new one.
func TestAnUnauthorizedSendExchangesAnew(t *testing.T) {
	t.Parallel()
	s, _ := sender(t, granted("ya29.revoked", time.Hour), sent("tok-1", http.StatusUnauthorized, logtest.Sentinel),
		granted("ya29.new", time.Hour), sent("tok-1", http.StatusOK, delivered))
	bell := &apiv1.Doorbell{Login: "abc"}
	if err := s.Send(t.Context(), "tok-1", "abc", bell); err == nil || errors.Is(err, fcm.ErrGone) {
		t.Fatalf("the unauthorized Send = %v, want an error that is not ErrGone", err)
	}
	if err := s.Send(t.Context(), "tok-1", "abc", bell); err != nil {
		t.Fatalf("the next Send = %v", err)
	}
}

// An answer from the token endpoint that holds no access token, or no lifetime past the renewal margin, is refused
// whole, quoting nothing, and nothing is sent.
func TestATokenAnswerWithoutATokenSendsNothing(t *testing.T) {
	t.Parallel()
	for name, answer := range map[string]httpstub.Response{
		"no token":        {Status: http.StatusOK, Body: httpstub.Body(`{"expires_in":3599,"note":"` + logtest.Sentinel + `"}`)},
		"no lifetime":     {Status: http.StatusOK, Body: httpstub.Body(`{"access_token":"` + logtest.Sentinel + `"}`)},
		"not JSON":        {Status: http.StatusOK, Body: httpstub.Body(logtest.Sentinel)},
		"a refused grant": {Status: http.StatusBadRequest, Body: httpstub.Body(`{"error":"` + logtest.Sentinel + `"}`)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _ := sender(t, func(*rsa.PublicKey) httpstub.Exchange {
				return httpstub.Checked(http.MethodPost, tokenURI, func(http.Header, []byte) error { return nil }, answer)
			})
			err := s.Send(context.Background(), "tok-1", "abc", &apiv1.Doorbell{Login: "abc"})
			if err == nil {
				t.Fatal("Send succeeded without an access token")
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the error quotes the answer, %s: %v", form, err)
			}
		})
	}
}
