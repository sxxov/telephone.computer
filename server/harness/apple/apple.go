// Package apple is APNs as the server's tests meet it: a Sender over a strict HTTP stub of APNs' sends, built from the
// shapes Apple's documentation gives, which takes a send only with a provider token the configured key signed for the
// configured team, to the configured topic, and with no apns-collapse-id; and the doorbells it rang, read back from
// what the stub was sent, each with its payload as APNs would deliver it to the app. Only tests import it.
package apple

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/server/push/apns"
	"telephone.computer/shared/chime"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

// The stubbed key's id, its team's, and the app's bundle id, every send's topic.
const (
	KeyID  = "ABC123DEFG"
	TeamID = "DEF123GHIJ"
	Topic  = "computer.telephone.test"
)

// The answers APNs gives a send it took, and a send to a token no install takes: one whose app is gone, and one APNs
// never issued in this environment.
const (
	Delivered      = ""
	Unregistered   = `{"reason":"Unregistered","timestamp":946684800000}`
	BadDeviceToken = `{"reason":"BadDeviceToken"}`
)

// key is the APNs key every Sender New returns signs with, made once for the test binary: a P-256 key, as Apple gives.
var key = sync.OnceValue(func() *ecdsa.PrivateKey {
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		panic(err)
	}
	return k
})

// MakeConfig is the configuration of APNs for the stubbed app, with the stubbed key as its .p8 file.
func MakeConfig(t testing.TB) config.APNs {
	t.Helper()
	der, err := x509.MarshalPKCS8PrivateKey(key())
	if err != nil {
		t.Fatal(err)
	}
	return config.APNs{
		Key:   sensitive.NewSecret(string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))),
		KeyID: KeyID, TeamID: TeamID, Topic: Topic,
	}
}

// FormatSendURL is where a send to token goes in production.
func FormatSendURL(token string) string { return apns.Production + apns.DevicePath + token }

// ExpectSandboxSend is ExpectSend for a token of APNs' sandbox, a development build's.
func ExpectSandboxSend(token string, status int, body string) stub.Exchange {
	return stub.Expect(http.MethodPost, apns.Sandbox+apns.DevicePath+token, func(header http.Header, _ []byte) error {
		return checkHeader(header)
	}, stub.Response{Status: status, Body: stub.Body(body)})
}

// Form is what a send's headers say of its doorbell: its push type, priority and expiration.
type Form struct{ PushType, Priority, Expiration string }

// ExpectSend is the exchange of a send to token, answered with status and body.
func ExpectSend(token string, status int, body string) stub.Exchange {
	return stub.Expect(http.MethodPost, FormatSendURL(token), func(header http.Header, _ []byte) error {
		return checkHeader(header)
	}, stub.Response{Status: status, Body: stub.Body(body)})
}

// ExpectRing is the exchange of a send to token whose headers say form, which APNs delivers.
func ExpectRing(token string, form Form) stub.Exchange {
	return stub.Expect(http.MethodPost, FormatSendURL(token), func(header http.Header, _ []byte) error {
		got := Form{header.Get("apns-push-type"), header.Get("apns-priority"), header.Get("apns-expiration")}
		if got != form {
			return fmt.Errorf("the send's form is %+v, want %+v", got, form)
		}
		return checkHeader(header)
	}, stub.Response{Status: http.StatusOK, Body: stub.Body(Delivered)})
}

// checkHeader refuses a send's header unless it names the stubbed topic, carries no apns-collapse-id, and carries a
// provider token the stubbed key signed, naming the key and its team, issued within the hour APNs takes it for.
func checkHeader(header http.Header) error {
	if topic := header.Get("apns-topic"); topic != Topic {
		return fmt.Errorf("the send's topic is %q, want %q", topic, Topic)
	}
	if _, ok := header["Apns-Collapse-Id"]; ok {
		return errors.New("the send carries an apns-collapse-id")
	}
	bearer, ok := strings.CutPrefix(header.Get("Authorization"), "bearer ")
	if !ok {
		return errors.New("the send carries no provider token")
	}
	signed, err := jwt.ParseSigned(bearer, []jose.SignatureAlgorithm{jose.ES256})
	if err != nil {
		return err
	}
	if len(signed.Headers) != 1 || signed.Headers[0].KeyID != KeyID {
		return fmt.Errorf("the provider token's headers are %+v, want kid %s", signed.Headers, KeyID)
	}
	var claims jwt.Claims
	if err := signed.Claims(&key().PublicKey, &claims); err != nil {
		return err
	}
	if claims.IssuedAt == nil {
		return errors.New("the provider token claims no issue time")
	}
	if age := time.Since(claims.IssuedAt.Time()); claims.Issuer != TeamID || age < 0 || age > time.Hour {
		return fmt.Errorf("the provider token claims %+v, %v old; want issued by %s within the hour", claims, age,
			TeamID)
	}
	return nil
}

// New returns a Sender for the stubbed app and key, whose sends exchanges answer in turn, and its stub.
func New(t testing.TB, exchanges ...stub.Exchange) (*apns.Sender, *http.Client) {
	t.Helper()
	client := stub.New(t, exchanges...)
	return apns.New(MakeConfig(t), client), client
}

// Rang is one doorbell a Sender sent: the token it rang, the payload as APNs delivers it to the app, which xcrun
// simctl push takes as it is, and the doorbell the payload holds.
type Rang struct {
	Token    string
	Payload  json.RawMessage
	Doorbell *apiv1.Doorbell
}

// ReadRings is every doorbell sent through client, a client New returned, in order, whatever APNs answered.
func ReadRings(t testing.TB, client *http.Client) []Rang {
	t.Helper()
	var rung []Rang
	for _, sent := range stub.ListSent(client) {
		token, ok := strings.CutPrefix(sent.URL, apns.Production+apns.DevicePath)
		if !ok {
			token, ok = strings.CutPrefix(sent.URL, apns.Sandbox+apns.DevicePath)
		}
		if !ok {
			continue
		}
		bell, err := chime.Decode([]byte(sent.Body))
		if err != nil {
			t.Fatal(err)
		}
		rung = append(rung, Rang{Token: token, Payload: json.RawMessage(sent.Body), Doorbell: bell})
	}
	return rung
}
