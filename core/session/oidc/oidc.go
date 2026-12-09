// Package oidc owns the trust boundary for identity providers' web callbacks and token endpoints.
package oidc

import (
	"errors"
	"fmt"
	"net/http"
)

var (
	ErrUnreachable     = errors.New("token endpoint unreachable")
	ErrInvalidCallback = errors.New("invalid provider callback")
	ErrCanceled        = errors.New("sign-in canceled at provider")
)

// Refusal carries the HTTP status alone so the upstream's words cannot reach a log.
type Refusal struct {
	status int
}

func (r Refusal) Error() string {
	return fmt.Sprintf("token exchange refused (HTTP %d)", r.status)
}

type Client struct {
	transport http.RoundTripper
}

func New(transport http.RoundTripper) *Client {
	return &Client{transport: transport}
}
