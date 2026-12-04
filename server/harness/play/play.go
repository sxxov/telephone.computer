// Package play stands in for the Play Developer API and its service-account token endpoint in subscription tests.
package play

import (
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/http"
	"time"

	"telephone.computer/server/google"
	"telephone.computer/shared/harness/stub"
)

type Store struct {
	Host, Package, Email string
	Key                  *rsa.PrivateKey
}

func (s Store) AnswerAccess(now time.Time, access string) stub.Exchange {
	return stub.Post(google.TokenURI, s.encodeGrant(now), stub.Response{Status: http.StatusOK, Body: stub.Body(
		`{"access_token":"` + access + `","expires_in":3599,"token_type":"Bearer"}`)})
}

func (s Store) AnswerAccessRefused(now time.Time) stub.Exchange {
	return stub.Post(google.TokenURI, s.encodeGrant(now), stub.Response{
		Status: http.StatusBadRequest, Body: stub.Body(`{"error":"invalid_grant"}`),
	})
}

func (s Store) AnswerPurchase(token string, status int, body string) stub.Exchange {
	return stub.Exchange{
		Request: stub.Request{Method: http.MethodGet, URL: s.Host + "/androidpublisher/v3/applications/" +
			s.Package + "/purchases/subscriptionsv2/tokens/" + token},
		Response: stub.Response{Status: status, Body: stub.Body(body)},
	}
}

// AnswerPurchaseWithAccess binds the token grant and purchase to the same fake clock.
func (s Store) AnswerPurchaseWithAccess(token, access string, status int, body func(time.Time) string) func(time.Time) []stub.Exchange {
	return func(now time.Time) []stub.Exchange {
		var response string
		if status == http.StatusOK {
			response = body(now)
		}
		return []stub.Exchange{s.AnswerAccess(now, access), s.AnswerPurchase(token, status, response)}
	}
}

// RS256 is deterministic, so the stub can match the documented assertion byte for byte.
func (s Store) encodeGrant(now time.Time) string {
	encode := base64.RawURLEncoding.EncodeToString
	signing := encode([]byte(`{"alg":"RS256","typ":"JWT"}`)) + "." + encode(fmt.Appendf(nil,
		`{"aud":"https://oauth2.googleapis.com/token","exp":%d,"iat":%d,"iss":%q,`+
			`"scope":"https://www.googleapis.com/auth/androidpublisher"}`, now.Add(time.Hour).Unix(), now.Unix(), s.Email))
	digest := sha256.Sum256([]byte(signing))
	signature, err := rsa.SignPKCS1v15(nil, s.Key, crypto.SHA256, digest[:])
	if err != nil {
		panic(err)
	}
	return "assertion=" + signing + "." + encode(signature) + "&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer"
}
