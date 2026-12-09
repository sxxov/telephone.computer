package oidc

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/iotest"

	"telephone.computer/shared/google"
)

func TestAnInterruptedGoogleTokenResponseIsUnreachable(t *testing.T) {
	t.Parallel()
	for name, body := range map[string]io.ReadCloser{
		"reading ends early": io.NopCloser(io.MultiReader(strings.NewReader(`{"id_token":`),
			iotest.ErrReader(io.ErrUnexpectedEOF))),
		"closing fails": googleBodyWithCloseError{strings.NewReader(`{"id_token":"eyJhbGciOiJSUzI1NiJ9.e30.c2ln"}`)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			client := New(googleRoundTrip(func(req *http.Request) (*http.Response, error) {
				if req.URL.String() != google.TokenURI || req.Method != http.MethodPost {
					t.Error("the exchange did not post to Google's token endpoint")
				}
				if err := req.Body.Close(); err != nil {
					return nil, err
				}
				return &http.Response{StatusCode: http.StatusOK, Body: body}, nil
			}))
			_, _, err := client.ExchangeGoogleCode(t.Context(), "client", "app.fixture:/oauth2callback", "code", "verifier")
			if err != ErrUnreachable {
				t.Errorf("the exchange returned %v; want ErrUnreachable", err)
			}
		})
	}
}

type googleRoundTrip func(*http.Request) (*http.Response, error)

func (f googleRoundTrip) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

type googleBodyWithCloseError struct {
	io.Reader
}

func (googleBodyWithCloseError) Close() error {
	return io.ErrUnexpectedEOF
}
