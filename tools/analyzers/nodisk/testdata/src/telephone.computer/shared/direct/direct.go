// Package direct is a stub of shared/direct's transports. It sets a dialer, outside the content path: the rule does
// not reach it.
package direct

import (
	"net"
	"net/http"
	"time"
)

func Transport() *http.Transport { return http.DefaultTransport.(*http.Transport).Clone() }

func Hasty(connect time.Duration) *http.Transport {
	t := Transport()
	t.DialContext = (&net.Dialer{Timeout: connect}).DialContext
	return t
}
