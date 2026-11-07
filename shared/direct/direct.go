// Package direct is what every HTTP client of ours builds on: the server's (Sentry's, the one fetching the identity
// providers' ID token keys, OpenAI's gateway and the bucket's S3 client) and httpstub's cassette recorder. Its
// transport takes no proxy from the environment, so no request of the server's, with its keys or its content, goes
// through a proxy HTTPS_PROXY or HTTP_PROXY names (server/config's Runtime), and a recording connects as the server
// does. RetryAfter reads the standard header an answer asks for time with.
package direct

import (
	"net"
	"net/http"
	"strconv"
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

// RetryAfter is how long an answer's standard Retry-After asks to wait: its seconds, or until its HTTP date (0 once
// that has passed), or -1 when the answer has none or it is neither.
func RetryAfter(header http.Header) time.Duration {
	value := header.Get("Retry-After")
	if seconds, err := strconv.ParseFloat(value, 64); err == nil && seconds >= 0 {
		return time.Duration(seconds * float64(time.Second))
	}
	if at, err := http.ParseTime(value); err == nil {
		return max(0, time.Until(at))
	}
	return -1
}
