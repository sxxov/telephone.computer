// Package direct is what every HTTP client of ours builds on: the server's (Sentry's, the one fetching the identity
// providers' ID token keys, OpenAI's gateway and the bucket's S3 client) and shared/harness/stub's cassette recorder.
// Its transport takes no proxy from the environment, so no request of the server's, with its keys or its content, goes
// through a proxy HTTPS_PROXY or HTTP_PROXY names (server/config's Runtime), and a recording connects as the server
// does. RetryAfter reads the standard header an answer asks for time with, and Exchange reads an answer within a bound.
package direct

import (
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// NewTransport returns a new transport with no proxy, for one client to tune and own: a clone of net/http's
// DefaultTransport, whose settings each Go release keeps (proposal 0011), without its Proxy, which takes the proxy
// from the environment. This is the one package that may name DefaultTransport (tools/lint/boundary).
func NewTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	return t
}

// keepAlive is how often a hasty transport's dialer probes an idle connection.
const keepAlive = 30 * time.Second

// MakeHasty returns NewTransport's transport with a dialer of its own, which gives up connecting after connect, for a
// client whose host must answer fast: OpenAI's gateway. The content path is handed this transport, never a dialer, and
// sets none (tools/lint/disk), so it needs no import of net, which would let it open any socket.
func MakeHasty(connect time.Duration) *http.Transport {
	t := NewTransport()
	t.DialContext = (&net.Dialer{Timeout: connect, KeepAlive: keepAlive}).DialContext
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

// Exchange sends req through client and returns its answer's status and at most bytesMax of its body, which it closes,
// so an upstream that answers without end costs a bounded read.
func Exchange(client *http.Client, req *http.Request, bytesMax int64) (int, []byte, error) {
	res, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	answer, err := io.ReadAll(io.LimitReader(res.Body, bytesMax))
	if err := errors.Join(err, res.Body.Close()); err != nil {
		return 0, nil, err
	}
	return res.StatusCode, answer, nil
}
