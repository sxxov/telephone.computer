package fcm_test

import (
	"crypto/rsa"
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

	"telephone.computer/server/harness/firebase"
	"telephone.computer/server/push/fcm"
	"telephone.computer/shared/chime"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/google"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

const sendURL = firebase.SendURL

// newSender returns a Sender for a service account holding a new RSA key, reaching Google through exchanges, which can
// check the assertion against the configured email and key.
func newSender(t *testing.T, exchanges ...func(*rsa.PublicKey, string) stub.Exchange) (*fcm.Sender, *http.Client) {
	cfg, pub := firebase.MakeConfig(t)
	stubbed := make([]stub.Exchange, 0, len(exchanges))
	for _, e := range exchanges {
		stubbed = append(stubbed, e(pub, cfg.Account.Email))
	}
	client := stub.New(t, stubbed...)
	return fcm.New(cfg, client), client
}

// answerGrant returns the token endpoint's exchange: it takes only a JWT-bearer assertion that the service account's
// key signed, issued by the account to the endpoint for an hour, asking for FCM's scope alone; and answers with access,
// valid for lifetime.
func answerGrant(access string, lifetime time.Duration) func(*rsa.PublicKey, string) stub.Exchange {
	return func(pub *rsa.PublicKey, email string) stub.Exchange {
		return stub.Expect(http.MethodPost, google.TokenURI, func(_ http.Header, body []byte) error {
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
			if since := time.Since(claims.IssuedAt.Time()); claims.Issuer != email || len(claims.Audience) != 1 ||
				claims.Audience[0] != google.TokenURI || scope.Scope != fcm.Scope || since < 0 || since > time.Minute ||
				claims.Expiry.Time().Sub(claims.IssuedAt.Time()) != time.Hour {
				return fmt.Errorf("the assertion claims %+v and %+v", claims, scope)
			}
			return nil
		}, stub.Response{Status: http.StatusOK, Body: stub.Body(fmt.Sprintf(
			`{"access_token":%q,"expires_in":%d,"token_type":"Bearer"}`, access, int(lifetime.Seconds())))})
	}
}

// answerSend answers a send of a doorbell naming linked account "abc" to token with status and body.
func answerSend(token string, status int, body string) func(*rsa.PublicKey, string) stub.Exchange {
	// Doorbell{login: "abc"} in its binary form is 0a 03 61 62 63, "CgNhYmM" in unpadded base64url.
	return func(*rsa.PublicKey, string) stub.Exchange {
		return stub.Post(sendURL, formatSendBody(token, "abc", "HIGH", "CgNhYmM"),
			stub.Response{Status: status, Body: stub.Body(body)})
	}
}

func formatSendBody(token, collapse, priority, doorbell string) string {
	return fmt.Sprintf(`{"message":{"android":{"collapse_key":%q,"priority":%q},"data":{%q:%q},"token":%q}}`,
		collapse, priority, chime.Key, doorbell, token)
}

// answerDelivered answers a send of doorbell to token, under collapse, at priority, with FCM's success.
func answerDelivered(token, collapse, priority, doorbell string) func(*rsa.PublicKey, string) stub.Exchange {
	return func(*rsa.PublicKey, string) stub.Exchange {
		return stub.Post(sendURL, formatSendBody(token, collapse, priority, doorbell),
			stub.Response{Status: http.StatusOK, Body: stub.Body(firebase.Delivered)})
	}
}

const delivered = firebase.Delivered

// A send rings the token with the doorbell alone, under its collapse key, with an access token the
// service account is given for FCM's scope: one exchange serves the sends after it.
func TestSendRingsTheTokenAsTheServiceAccount(t *testing.T) {
	t.Parallel()
	s, client := newSender(t, answerGrant("ya29.first", time.Hour), answerSend("tok-1", http.StatusOK, delivered),
		answerSend("tok-2", http.StatusOK, delivered))
	bell := &apiv1.Doorbell{Login: "abc"}
	for _, token := range []string{"tok-1", "tok-2"} {
		if err := s.Send(t.Context(), token, "abc", bell); err != nil {
			t.Fatalf("Send to %s = %v", token, err)
		}
	}
	var auth []string
	for _, req := range stub.ListSent(client) {
		if req.URL == sendURL {
			auth = append(auth, req.Authorization)
		}
	}
	if want := []string{"Bearer ya29.first", "Bearer ya29.first"}; !slices.Equal(auth, want) {
		t.Errorf("the sends carried %q, want %q", auth, want)
	}
}

// Only a doorbell that names a linked account shows a notification, so only it wakes the device at high priority: FCM
// deprioritizes an app whose high-priority messages show nothing, which a server change and a challenge do.
func TestOnlyALinkedAccountsDoorbellRingsAtHighPriority(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		bell     *apiv1.Doorbell
		collapse string
		priority string
	}{
		"a linked account": {&apiv1.Doorbell{Login: "abc"}, "linked:abc", "HIGH"},
		"a server change":  {&apiv1.Doorbell{}, "server", "NORMAL"},
		"a challenge":      {&apiv1.Doorbell{Challenge: "proof-me"}, "challenge", "NORMAL"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			encoded, err := chime.Encode(tc.bell)
			if err != nil {
				t.Fatal(err)
			}
			s, _ := newSender(t, answerGrant("ya29.a", time.Hour),
				answerDelivered("tok-1", tc.collapse, tc.priority, encoded))
			if err := s.Send(t.Context(), "tok-1", tc.collapse, tc.bell); err != nil {
				t.Fatalf("Send = %v", err)
			}
		})
	}
}

// formatGone returns FCM's answer of a 400 whose BadRequest detail names fields, holding the sentinel in its message.
func formatGone(fields ...string) string {
	violations := ""
	for i, f := range fields {
		if i > 0 {
			violations += ","
		}
		violations += `{"field":"` + f + `","description":"Invalid registration token"}`
	}
	return `{"error":{"code":400,"message":"` + sink.Sentinel + `","status":"INVALID_ARGUMENT","details":[` +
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
		"unregistered": {http.StatusNotFound, `{"error":{"code":404,"message":"` + sink.Sentinel +
			`","status":"NOT_FOUND","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError",` +
			`"errorCode":"UNREGISTERED"}]}}`, true},
		"a token FCM never issued":        {http.StatusBadRequest, formatGone("message.token"), true},
		"a payload FCM refuses":           {http.StatusBadRequest, formatGone("message.android.collapse_key"), false},
		"the token and the payload":       {http.StatusBadRequest, formatGone("message.token", "message.data"), false},
		"a 400 that names no field":       {http.StatusBadRequest, `{"error":{"message":"` + sink.Sentinel + `"}}`, false},
		"a quota exceeded":                {http.StatusTooManyRequests, sink.Sentinel, false},
		"FCM down":                        {http.StatusServiceUnavailable, sink.Sentinel, false},
		"a sender FCM does not authorize": {http.StatusForbidden, sink.Sentinel, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _ := newSender(t, answerGrant("ya29.a", time.Hour), answerSend("tok-1", tc.status, tc.body))
			err := s.Send(t.Context(), "tok-1", "abc", &apiv1.Doorbell{Login: "abc"})
			if err == nil || errors.Is(err, fcm.ErrGone) != tc.gone {
				t.Fatalf("Send = %v, want an error that is ErrGone: %t", err, tc.gone)
			}
			if form, holds := sink.FindSentinel(err.Error()); holds {
				t.Errorf("the error quotes the answer, %s: %v", form, err)
			}
		})
	}
}

func TestAMalformedRedirectDoesNotQuoteTheDoorbell(t *testing.T) {
	t.Parallel()
	bell := &apiv1.Doorbell{Login: sink.Sentinel}
	encoded, err := chime.Encode(bell)
	if err != nil {
		t.Fatal(err)
	}
	redirect := func(*rsa.PublicKey, string) stub.Exchange {
		return stub.Post(sendURL, formatSendBody("tok-1", "linked-ref-1", "HIGH", encoded), stub.Response{
			Status: http.StatusTemporaryRedirect,
			Header: http.Header{"Location": {"/%zz/" + encoded}},
		})
	}
	s, _ := newSender(t, answerGrant("ya29.a", time.Hour), redirect)
	err = s.Send(t.Context(), "tok-1", "linked-ref-1", bell)
	var redirectErr *url.Error
	if !errors.As(err, &redirectErr) {
		t.Fatal("Send did not preserve the redirect error")
	}
	if _, holds := sink.FindSentinel(redirectErr.Error()); !holds {
		t.Fatal("net/http's redirect error did not quote the doorbell")
	}
	for _, output := range []string{err.Error(), fmt.Sprintf("%+v", err), fmt.Sprintf("%#v", err)} {
		if form, holds := sink.FindSentinel(output); holds {
			t.Errorf("the returned error quotes the doorbell, %s", form)
		}
	}
}

// A send FCM refuses as unauthorized drops the access token, so the next send exchanges for a new one. A forbidden
// send, as a token of another sender's project answers, is about the device's token, so the access token is kept.
func TestOnlyAnUnauthorizedSendExchangesAnew(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		status int
		next   []func(*rsa.PublicKey, string) stub.Exchange
	}{
		"unauthorized": {http.StatusUnauthorized, []func(*rsa.PublicKey, string) stub.Exchange{
			answerGrant("ya29.new", time.Hour), answerSend("tok-1", http.StatusOK, delivered)}},
		"forbidden": {http.StatusForbidden, []func(*rsa.PublicKey, string) stub.Exchange{
			answerSend("tok-1", http.StatusOK, delivered)}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _ := newSender(t, append([]func(*rsa.PublicKey, string) stub.Exchange{answerGrant("ya29.first", time.Hour),
				answerSend("tok-1", tc.status, sink.Sentinel)}, tc.next...)...)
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
	cfg, pub := firebase.MakeConfig(t)
	client := stub.New(t, answerGrant("ya29."+sink.Sentinel, time.Hour)(pub, cfg.Account.Email), answerSend("tok-1", http.StatusOK, delivered)(pub, cfg.Account.Email))
	s := fcm.New(cfg, client)
	if err := s.Send(t.Context(), "tok-1", "abc", &apiv1.Doorbell{Login: "abc"}); err != nil {
		t.Fatal(err)
	}
	// Sender has no exported field, so it is marshalled as a field of a value that holds it, as a log attribute's
	// would.
	encoded, err := json.Marshal(struct{ Sender *fcm.Sender }{s})
	if err != nil {
		t.Fatal(err)
	}
	for _, printed := range []string{fmt.Sprintf("%v", s), fmt.Sprintf("%+v", s), fmt.Sprintf("%#v", s), string(encoded)} {
		if form, holds := sink.FindSentinel(printed); holds {
			t.Errorf("printing a Sender shows its access token, %s: %s", form, printed)
		}
		for line := range strings.Lines(sensitive.RevealSecret(cfg.Account.Key)) {
			if strings.Contains(printed, strings.TrimSpace(line)) {
				t.Errorf("printing a Sender shows the key's PEM line %q: %s", line, printed)
			}
		}
	}
}
