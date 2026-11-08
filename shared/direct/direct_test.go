package direct_test

import (
	"math"
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/shared/direct"
)

// A transport takes no proxy, whatever the environment says, and keeps DefaultTransport's settings; a hasty one keeps
// them too, with a dialer of its own; and each is its own: tuning one leaves the next alone.
func TestATransportTakesNoProxyAndIsItsOwn(t *testing.T) {
	t.Parallel()
	first := direct.Transport()
	first.MaxIdleConnsPerHost = 64
	second := direct.Transport()
	hasty := direct.Hasty(time.Second)
	if first.Proxy != nil || second.Proxy != nil || hasty.Proxy != nil {
		t.Error("a transport takes a proxy")
	}
	// a zero transport has none of these, and DefaultTransport's clone all of them
	if second.TLSHandshakeTimeout == 0 || second.IdleConnTimeout == 0 || !second.ForceAttemptHTTP2 ||
		second.DialContext == nil {
		t.Error("a transport lost DefaultTransport's settings")
	}
	if hasty.TLSHandshakeTimeout != second.TLSHandshakeTimeout || hasty.IdleConnTimeout != second.IdleConnTimeout ||
		!hasty.ForceAttemptHTTP2 || hasty.DialContext == nil {
		t.Error("a hasty transport lost a transport's settings, or its dialer")
	}
	if second.MaxIdleConnsPerHost == 64 || first == second {
		t.Error("tuning one transport tuned the next")
	}
}

// Retry-After asks for delay-seconds, digits only, or until an HTTP date; a date passed asks for none, and more seconds
// than a time.Duration holds ask for the longest one. An answer without one, or with one that is neither, as a
// fraction, an exponent, infinity or a sign is, asks for nothing it names.
func TestRetryAfterReadsSecondsOrAnHTTPDate(t *testing.T) {
	t.Parallel()
	longest := time.Duration(math.MaxInt64).Truncate(time.Second)
	for name, tc := range map[string]struct {
		value func(now time.Time) string // the header's value; empty: no header
		want  time.Duration
	}{
		"seconds":                              {value: is("2"), want: 2 * time.Second},
		"an HTTP date":                         {value: date(5 * time.Second), want: 5 * time.Second},
		"an HTTP date gone":                    {value: date(-5 * time.Second), want: 0},
		"more than a Duration":                 {value: is("10000000000"), want: longest},
		"more than a uint64":                   {value: is("99999999999999999999"), want: longest},
		"more than a uint64, then not a digit": {value: is("99999999999999999999x"), want: -1},
		"no header":                            {value: is(""), want: -1},
		"neither":                              {value: is("soon"), want: -1},
		"negative seconds":                     {value: is("-2"), want: -1},
		"a signed number":                      {value: is("+2"), want: -1},
		"a fraction":                           {value: is("1.5"), want: -1},
		"an exponent past a range":             {value: is("1e300"), want: -1},
		"infinity":                             {value: is("inf"), want: -1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				header := http.Header{}
				if v := tc.value(time.Now()); v != "" {
					header.Set("Retry-After", v)
				}
				if got := direct.RetryAfter(header); got != tc.want {
					t.Errorf("RetryAfter(%q) = %v, want %v", header.Get("Retry-After"), got, tc.want)
				}
			})
		})
	}
}

// is is a Retry-After value that is value whenever it is read.
func is(value string) func(now time.Time) string { return func(time.Time) string { return value } }

// date is a Retry-After value that names the time in after from now as an HTTP date.
func date(after time.Duration) func(now time.Time) string {
	return func(now time.Time) string { return now.Add(after).UTC().Format(http.TimeFormat) }
}
