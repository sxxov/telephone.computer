//go:build integration

package sync

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The audience the API is told Sign in with Apple tokens are issued to.
const fakeAppleClientID = "computer.telephone.messenger"

// fakeProvider is a synthetic Apple for the harness (P3-16): it signs identity tokens with the fixed test key of
// tests/support/fake-provider-key.json, which signs nothing real, and serves its public half as a key set on
// loopback, which the API reads through APPLE_JWKS_URL like Apple's own.
type fakeProvider struct {
	key    *rsa.PrivateKey
	kid    string
	server *httptest.Server
}

type privateJWK struct {
	N   string `json:"n"`
	E   string `json:"e"`
	D   string `json:"d"`
	P   string `json:"p"`
	Q   string `json:"q"`
	Kid string `json:"kid"`
}

func jwkInt(t *testing.T, value string) *big.Int {
	raw, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		t.Fatal(err)
	}
	return new(big.Int).SetBytes(raw)
}

func startFakeProvider(t *testing.T, root string) *fakeProvider {
	raw, err := os.ReadFile(filepath.Join(root, "tests/support/fake-provider-key.json"))
	if err != nil {
		t.Fatal(err)
	}
	var jwk privateJWK
	if err := json.Unmarshal(raw, &jwk); err != nil {
		t.Fatal(err)
	}
	key := &rsa.PrivateKey{
		PublicKey: rsa.PublicKey{N: jwkInt(t, jwk.N), E: int(jwkInt(t, jwk.E).Int64())},
		D:         jwkInt(t, jwk.D),
		Primes:    []*big.Int{jwkInt(t, jwk.P), jwkInt(t, jwk.Q)},
	}
	key.Precompute()
	keys, _ := json.Marshal(map[string]any{"keys": []map[string]string{
		{"kty": "RSA", "n": jwk.N, "e": jwk.E, "kid": jwk.Kid, "alg": "RS256", "use": "sig"},
	}})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(keys)
	}))
	t.Cleanup(server.Close)
	return &fakeProvider{key: key, kid: jwk.Kid, server: server}
}

func segment(t *testing.T, value any) string {
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(encoded)
}

// signInBody is the body of POST /api/auth/sign-in/social for the user: a fresh token and the nonce it carries.
func (provider *fakeProvider) signInBody(t *testing.T, email string) map[string]any {
	nonceBytes := make([]byte, 32)
	if _, err := rand.Read(nonceBytes); err != nil {
		t.Fatal(err)
	}
	nonce := base64.RawURLEncoding.EncodeToString(nonceBytes)
	now := time.Now().Unix()
	signed := segment(t, map[string]string{"alg": "RS256", "kid": provider.kid, "typ": "JWT"}) + "." +
		segment(t, map[string]any{
			"iss": "https://appleid.apple.com", "aud": fakeAppleClientID, "sub": "subject:" + email,
			"iat": now, "exp": now + 3600, "nonce": nonce, "email": email, "email_verified": true,
		})
	sum := sha256.Sum256([]byte(signed))
	signature, err := rsa.SignPKCS1v15(rand.Reader, provider.key, crypto.SHA256, sum[:])
	if err != nil {
		t.Fatal(err)
	}
	return map[string]any{
		"provider": "apple",
		"idToken":  map[string]string{"token": signed + "." + base64.RawURLEncoding.EncodeToString(signature), "nonce": nonce},
	}
}
