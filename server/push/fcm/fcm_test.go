package fcm_test

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"google.golang.org/protobuf/proto"

	"telephone.computer/server/push/fcm"
	"telephone.computer/server/push/fcm/fcmtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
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
	return fcm.New(cfg, client), client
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
		return httpstub.Post(sendURL, sendBody(token, "abc", "CgNhYmM"),
			httpstub.Response{Status: status, Body: httpstub.Body(body)})
	}
}

func sendBody(token, collapse, doorbell string) string {
	return fmt.Sprintf(`{"message":{"android":{"collapse_key":%q,"priority":"HIGH"},"data":{"doorbell":%q},"token":%q}}`,
		collapse, doorbell, token)
}

const delivered = fcmtest.Delivered

// A send rings the token with the doorbell alone, under its collapse key, at high priority, with an access token the
// service account is given for FCM's scope: one exchange serves the sends after it.
func TestSendRingsTheTokenAsTheServiceAccount(t *testing.T) {
	t.Parallel()
	s, client := sender(t, granted("ya29.first", time.Hour), sent("tok-1", http.StatusOK, delivered),
		sent("tok-2", http.StatusOK, delivered))
	bell := &apiv1.Doorbell{Login: "abc"}
	for _, token := range []string{"tok-1", "tok-2"} {
		if err := s.Send(t.Context(), token, "abc", bell); err != nil {
			t.Fatalf("Send to %s = %v", token, err)
		}
	}
	var auth []string
	for _, req := range httpstub.SentTo(client) {
		if req.URL == sendURL {
			auth = append(auth, req.Authorization)
		}
	}
	if want := []string{"Bearer ya29.first", "Bearer ya29.first"}; !slices.Equal(auth, want) {
		t.Errorf("the sends carried %q, want %q", auth, want)
	}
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

func TestAFailedTransportDoesNotQuoteTheDoorbell(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancelCause(t.Context())
	defer cancel(nil)
	bell := &apiv1.Doorbell{Login: logtest.Sentinel}
	wire, err := proto.Marshal(bell)
	if err != nil {
		t.Fatal(err)
	}
	want := sendBody("tok-1", "login-ref-1", base64.RawURLEncoding.EncodeToString(wire))
	echo := func(*rsa.PublicKey) httpstub.Exchange {
		return httpstub.Hung(httpstub.Checked(http.MethodPost, sendURL, func(_ http.Header, body []byte) error {
			if string(body) != want {
				return errors.New("unexpected FCM request body")
			}
			cancel(fmt.Errorf("FCM transport failed while sending %s", body))
			return nil
		}, httpstub.Response{}))
	}
	s, _ := sender(t, granted("ya29.a", time.Hour), echo)
	err = s.Send(ctx, "tok-1", "login-ref-1", bell)
	if cause := context.Cause(ctx); cause == nil || !errors.Is(err, cause) {
		t.Fatal("Send did not return the failed transport's error")
	}
	for _, output := range []string{err.Error(), fmt.Sprintf("%+v", err), fmt.Sprintf("%#v", err)} {
		if form, holds := logtest.Holds(output); holds {
			t.Errorf("the transport error quotes the doorbell, %s", form)
		}
	}
}

// A send FCM refuses as unauthorized drops the access token, so the next send exchanges for a new one. A forbidden
// send, as a token of another sender's project answers, is about the device's token, so the access token is kept.
func TestOnlyAnUnauthorizedSendExchangesAnew(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		status int
		next   []func(*rsa.PublicKey) httpstub.Exchange
	}{
		"unauthorized": {http.StatusUnauthorized, []func(*rsa.PublicKey) httpstub.Exchange{
			granted("ya29.new", time.Hour), sent("tok-1", http.StatusOK, delivered)}},
		"forbidden": {http.StatusForbidden, []func(*rsa.PublicKey) httpstub.Exchange{
			sent("tok-1", http.StatusOK, delivered)}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _ := sender(t, append([]func(*rsa.PublicKey) httpstub.Exchange{granted("ya29.first", time.Hour),
				sent("tok-1", tc.status, logtest.Sentinel)}, tc.next...)...)
			bell := &apiv1.Doorbell{Login: "abc"}
			if err := s.Send(t.Context(), "tok-1", "abc", bell); err == nil || errors.Is(err, fcm.ErrGone) {
				t.Fatalf("the refused Send = %v, want an error that is not ErrGone", err)
			}
			if err := s.Send(t.Context(), "tok-1", "abc", bell); err != nil {
				t.Fatalf("the next Send = %v", err)
			}
		})
	}
}

// Printing a Sender after a send, in any of fmt's forms or as JSON, shows neither its access token nor any part of the
// service account's key.
func TestPrintingASenderShowsNoCredential(t *testing.T) {
	t.Parallel()
	cfg, pub := fcmtest.Config(t)
	client := httpstub.New(t, granted("ya29."+logtest.Sentinel, time.Hour)(pub), sent("tok-1", http.StatusOK, delivered)(pub))
	s := fcm.New(cfg, client)
	if err := s.Send(t.Context(), "tok-1", "abc", &apiv1.Doorbell{Login: "abc"}); err != nil {
		t.Fatal(err)
	}
	// Sender has no exported field, so it is marshalled as a field of a value that holds it, as a log attribute's would.
	encoded, err := json.Marshal(struct{ Sender *fcm.Sender }{s})
	if err != nil {
		t.Fatal(err)
	}
	for _, printed := range []string{fmt.Sprintf("%v", s), fmt.Sprintf("%+v", s), fmt.Sprintf("%#v", s), string(encoded)} {
		if form, holds := logtest.Holds(printed); holds {
			t.Errorf("printing a Sender shows its access token, %s: %s", form, printed)
		}
		for line := range strings.Lines(sensitive.RevealSecret(cfg.Account.Key)) {
			if strings.Contains(printed, strings.TrimSpace(line)) {
				t.Errorf("printing a Sender shows the key's PEM line %q: %s", line, printed)
			}
		}
	}
}
