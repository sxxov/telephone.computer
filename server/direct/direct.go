// Package direct is the transport of every HTTP client the server makes: Sentry's, the one fetching the identity
// providers' ID token keys, OpenAI's gateway and the bucket's S3 client. It takes no proxy from the environment, so no
// request of the server's, with its keys or its content, goes through a proxy HTTPS_PROXY or HTTP_PROXY names
// (server/config's Runtime).
package direct

import (
	"net"
	"net/http"
	"time"
)

// Transport returns a new transport with no proxy, for one client to tune and own. Its settings are those of
// net/http's DefaultTransport, written out, since DefaultTransport itself takes its proxy from the environment.
func Transport() *http.Transport {
	return &http.Transport{
		DialContext:           (&net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ExpectContinueTimeout: time.Second,
	}
}
