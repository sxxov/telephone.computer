// Package direct is what every HTTP client of ours builds on: the server's (Sentry's, the one fetching the identity
// providers' ID token keys, OpenAI's gateway and the bucket's S3 client) and httpstub's cassette recorder. Its
// transport takes no proxy from the environment, so no request of the server's, with its keys or its content, goes
// through a proxy HTTPS_PROXY or HTTP_PROXY names (server/config's Runtime), and a recording connects as the server
// does. RetryAfter reads the standard header an answer asks for time with.
package direct

import (
	"errors"
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// DefaultDial is how long DefaultTransport's dialer tries to connect, for a client whose host need not answer fast.
const DefaultDial = 30 * time.Second

// Transport returns a new transport with no proxy, for one client to tune and own: a clone of net/http's
// DefaultTransport, whose settings each Go release keeps, without its Proxy, which takes the proxy from the
// environment, and with a dialer of its own, which gives up connecting after dial and keeps a connection alive as
// DefaultTransport's does. A package that sends content is handed a transport, never a dialer, and needs no import of
// net, which would let it open any socket. This is the one package that may name DefaultTransport
// (tools/analyzers/validateonce).
func Transport(dial time.Duration) *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	t.DialContext = (&net.Dialer{Timeout: dial, KeepAlive: 30 * time.Second}).DialContext
	return t
}

// RetryAfter is how long an answer's standard Retry-After asks to wait: its delay-seconds, digits only (RFC 9110
// §10.2.3), up to the longest time.Duration; or until its HTTP date, 0 once that has passed; or -1 when the answer has
// none or it is neither.
func RetryAfter(header http.Header) time.Duration {
	value := header.Get("Retry-After")
	// ParseUint reports a range error at the first digit too many, before it reads the rest
	seconds, err := strconv.ParseUint(value, 10, 64)
	if err == nil || errors.Is(err, strconv.ErrRange) && strings.Trim(value, "0123456789") == "" {
		return time.Duration(min(seconds, uint64(math.MaxInt64/time.Second))) * time.Second
	}
	if at, err := http.ParseTime(value); err == nil {
		return max(0, time.Until(at))
	}
	return -1
}
