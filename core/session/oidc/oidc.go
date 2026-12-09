// Package oidc owns the trust boundary between the core and an identity provider's token endpoint.
package oidc

import (
	"errors"
	"fmt"
	"net/http"

	"telephone.computer/shared/direct"
)

var ErrUnreachable = errors.New("token endpoint unreachable")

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
	if transport == nil {
		transport = direct.NewTransport()
	}
	return &Client{transport: transport}
}
