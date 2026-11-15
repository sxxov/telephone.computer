// Package fcmtest is FCM as the server's tests meet it: a Sender over a strict HTTP stub of Google's token endpoint
// and FCM's sends, built from the shapes FCM's HTTP v1 documentation gives, and the doorbells it rang, read back from
// what the stub was sent. Only tests import it.
package fcmtest

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"testing"

	"google.golang.org/protobuf/proto"

	"telephone.computer/server/config"
	"telephone.computer/server/push/fcm"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/sensitive"
)

// Project and TokenURI are the stubbed service account's Firebase project and token endpoint, and SendURL its sends'.
const (
	Project  = "telephone-computer"
	TokenURI = "https://oauth2.googleapis.com/token"
	SendURL  = fcm.Endpoint + Project + "/messages:send"
)

// Config is the configuration of a service account holding a new RSA key, whose public half it also returns.
func Config(t testing.TB) (config.FCM, *rsa.PublicKey) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return config.FCM{
		ProjectID: Project, ClientEmail: "doorbells@" + Project + ".iam.gserviceaccount.com", TokenURI: TokenURI,
		PrivateKey: sensitive.NewSecret(string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))),
	}, &key.PublicKey
}

// Delivered is FCM's answer to a send it took.
const Delivered = `{"name":"projects/` + Project + `/messages/0:1"}`

// Unregistered is FCM's answer to a send to a token no install takes.
const Unregistered = `{"error":{"code":404,"message":"Requested entity was not found.","status":"NOT_FOUND",` +
	`"details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"UNREGISTERED"}]}}`

// Send is a send FCM answers with status and body, whatever it carries.
func Send(status int, body string) httpstub.Exchange {
	return httpstub.Checked(http.MethodPost, SendURL, func(http.Header, []byte) error { return nil },
		httpstub.Response{Status: status, Body: httpstub.Body(body)})
}

// New returns a Sender whose one token exchange Google grants, valid for an hour, and whose sends FCM answers with
// sends, in order; and the stub's client, which Rung reads.
func New(t testing.TB, sends ...httpstub.Exchange) (*fcm.Sender, *http.Client) {
	t.Helper()
	cfg, _ := Config(t)
	exchanges := append([]httpstub.Exchange{httpstub.Checked(http.MethodPost, TokenURI,
		func(http.Header, []byte) error { return nil }, httpstub.Response{Status: http.StatusOK, Body: httpstub.Body(
			`{"access_token":"ya29.stub","expires_in":3599,"token_type":"Bearer"}`)})}, sends...)
	client := httpstub.New(t, exchanges...)
	s, err := fcm.New(cfg, client)
	if err != nil {
		t.Fatal(err)
	}
	return s, client
}

// Rang is one doorbell a Sender sent: the token it rang, its collapse key, and the doorbell.
type Rang struct {
	Token, Collapse string
	Doorbell        *apiv1.Doorbell
}

// Rung is every doorbell sent through client, a client New returned, in order, whatever FCM answered.
func Rung(t testing.TB, client *http.Client) []Rang {
	t.Helper()
	var rung []Rang
	for _, sent := range httpstub.SentTo(client) {
		if sent.URL != SendURL {
			continue
		}
		var m struct {
			Message struct {
				Token   string            `json:"token"`
				Data    map[string]string `json:"data"`
				Android struct {
					CollapseKey string `json:"collapse_key"`
				} `json:"android"`
			} `json:"message"`
		}
		if err := json.Unmarshal([]byte(sent.Body), &m); err != nil {
			t.Fatal(err)
		}
		wire, err := base64.RawURLEncoding.DecodeString(m.Message.Data[fcm.PayloadKey])
		if err != nil {
			t.Fatal(err)
		}
		bell := &apiv1.Doorbell{}
		if err := proto.Unmarshal(wire, bell); err != nil {
			t.Fatal(err)
		}
		rung = append(rung, Rang{Token: m.Message.Token, Collapse: m.Message.Android.CollapseKey, Doorbell: bell})
	}
	return rung
}
