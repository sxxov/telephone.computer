package dev

import (
	"reflect"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/shared/digest"
)

// A token Sign makes verifies with its key alone, and carries the dev provider's issuer and audience, the subject,
// the times it was issued and expires lifetime later, the digest of the nonce, and the email as verified.
func TestSignMakesATokenForItsSubjectNonceAndKey(t *testing.T) {
	t.Parallel()
	key := []byte("0123456789abcdef0123456789abcdef")
	issued := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	token, err := Sign(key, Subject, "dev@telephone.test", "the-nonce", issued)
	if err != nil {
		t.Fatal(err)
	}
	tok, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{jose.HS256})
	if err != nil {
		t.Fatal(err)
	}
	if tok.Claims([]byte("fedcba9876543210fedcba9876543210"), &claims{}) == nil {
		t.Error("the token verifies with another key")
	}
	var got claims
	if err := tok.Claims(key, &got); err != nil {
		t.Fatal(err)
	}
	want := claims{
		Claims: jwt.Claims{
			Issuer: Issuer, Audience: jwt.Audience{Audience}, Subject: Subject,
			IssuedAt: jwt.NewNumericDate(issued), Expiry: jwt.NewNumericDate(issued.Add(lifetime)),
		},
		Nonce: digest.Sum(digest.SignInNonce, "the-nonce"), Email: "dev@telephone.test", EmailVerified: true,
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the token's claims = %+v; want %+v", got, want)
	}
}
