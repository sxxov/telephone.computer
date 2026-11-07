package direct_test

import (
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/direct"
)

// A transport takes no proxy, whatever the environment says, and each is its own: tuning one leaves the next alone.
func TestATransportTakesNoProxyAndIsItsOwn(t *testing.T) {
	t.Parallel()
	first := direct.Transport()
	first.MaxIdleConnsPerHost = 64
	second := direct.Transport()
	if first.Proxy != nil || second.Proxy != nil {
		t.Error("a transport takes a proxy")
	}
	if second.MaxIdleConnsPerHost == 64 || first == second {
		t.Error("tuning one transport tuned the next")
	}
}

// Retry-After asks for seconds or until an HTTP date, a date passed asks for none, and an answer without one, or with
// one that is neither, asks for nothing it names.
func TestRetryAfterReadsSecondsOrAnHTTPDate(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		value func(now time.Time) string // the header's value; empty: no header
		want  time.Duration
	}{
		"seconds":           {value: func(time.Time) string { return "2" }, want: 2 * time.Second},
		"an HTTP date":      {value: date(5 * time.Second), want: 5 * time.Second},
		"an HTTP date gone": {value: date(-5 * time.Second), want: 0},
		"no header":         {value: func(time.Time) string { return "" }, want: -1},
		"neither":           {value: func(time.Time) string { return "soon" }, want: -1},
		"negative seconds":  {value: func(time.Time) string { return "-2" }, want: -1},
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

// date is a Retry-After value that names the time in after from now as an HTTP date.
func date(after time.Duration) func(now time.Time) string {
	return func(now time.Time) string { return now.Add(after).UTC().Format(http.TimeFormat) }
}
