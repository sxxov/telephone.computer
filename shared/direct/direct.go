// Package direct is what every HTTP client of ours builds on: the server's (Sentry's, the one fetching the identity
// providers' ID token keys, OpenAI's gateway and the bucket's S3 client) and httpstub's cassette recorder. Its
// transport takes no proxy from the environment, so no request of the server's, with its keys or its content, goes
// through a proxy HTTPS_PROXY or HTTP_PROXY names (server/config's Runtime), and a recording connects as the server
// does. RetryAfter reads the standard header an answer asks for time with.
package direct

import (
	"net/http"
	"strconv"
	"time"
)

// Transport returns a new transport with no proxy, for one client to tune and own: a clone of net/http's
// DefaultTransport, whose settings each Go release keeps, without its Proxy, which takes the proxy from the
// environment. This is the one package that may name DefaultTransport (tools/analyzers/validateonce).
func Transport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	return t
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
