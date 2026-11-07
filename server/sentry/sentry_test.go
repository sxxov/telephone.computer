package sentry_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/apitest"
	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
)

// project is the Sentry project the tests report to; nothing leaves the process.
var project = config.Reports{
	Endpoint: "https://o0.ingest.us.sentry.io/api/1/envelope/", Key: "0123456789abcdef", Environment: "staging-v3",
}

// A call that panics, carrying content in its value and a header, and a call that fails with an error naming a tenant
// file, each reach Sentry as an event: the procedure as its transaction, the error's code, and the panic's type and
// frames. No event holds the content, the file, the error's text or anything of the request. Each event's lines are
// checked as the log's are, by what they hold.
func TestAFailedCallReachesSentryWithoutItsContent(t *testing.T) {
	t.Parallel()
	const file = "tenants/5f0c9a3e.db"
	procedure := `"transaction":"` + apiv1connect.StateServiceGetStateProcedure + `","environment":"staging-v3"`
	for name, tc := range map[string]struct {
		call func(context.Context) (*apiv1.GetStateResponse, error)
		want []string // the event's lines, its message first
	}{
		"a panic": {
			func(context.Context) (*apiv1.GetStateResponse, error) { panic(errors.New(logtest.Sentinel + file)) },
			[]string{
				`"logentry":{"formatted":"` + logging.Panicked + `"}`, procedure,
				`"exception":{"values":[{"type":"*errors.errorString"`,
				// tests build without -trimpath, so the file's path is absolute here
				`{"function":"telephone.computer/server/sentry_test.TestAFailedCallReachesSentryWithoutItsContent.func`,
				`/server/sentry/sentry_test.go","lineno":`, `"in_app":true}`,
			},
		},
		"an error the server caused": {
			func(context.Context) (*apiv1.GetStateResponse, error) {
				return nil, fmt.Errorf("select from %s: %w", file, errors.New("disk I/O error"))
			},
			[]string{`"logentry":{"formatted":"call failed"}`, procedure, `"tags":{"code":"unknown"}`},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := logtest.New(t)
			up := &ingest{}
			reports := sentry.New(project, &http.Client{Transport: up}, logging.New(log))
			authorized := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
				return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
					req.Header().Set("Authorization", "Bearer "+logtest.Sentinel)
					return next(ctx, req)
				}
			})
			ts, client := apitest.ServeState(logging.NewReporting(log, reports), tc.call,
				connect.WithInterceptors(authorized))
			if _, err := client.GetState(t.Context(), &apiv1.GetStateRequest{}); err == nil {
				t.Fatal("the call succeeded")
			}
			ts.Close()
			if err := reports.Close(t.Context()); err != nil {
				t.Fatal(err)
			}

			found := false
			for _, r := range up.requests() {
				if r.url != project.Endpoint || r.header.Get("Content-Type") != "application/x-sentry-envelope" ||
					!strings.Contains(r.header.Get("X-Sentry-Auth"), "sentry_key="+project.Key) {
					t.Errorf("sent %s with %v, want the project's envelope endpoint and key", r.url, r.header)
				}
				e, err := read(r.body)
				if err = errors.Join(err, clean(r.body, file, "disk I/O", "127.0.0.1", "Bearer")); err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(e, tc.want[0]) {
					continue
				}
				found = true
				for _, line := range tc.want[1:] {
					if !strings.Contains(e, line) {
						t.Errorf("the event does not hold %s:\n%s", line, e)
					}
				}
			}
			if !found {
				t.Errorf("Sentry got no event holding %s", tc.want[0])
			}
		})
	}
}

// A condition logged every minute while it lasts costs one event per sentry.Every: a report like one queued within
// sentry.Every is dropped, one unlike it is not, and sentry.Every on it is sent again.
func TestAReportLikeOneQueuedWithinEveryIsDropped(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		up := &ingest{}
		reports := sentry.New(project, &http.Client{Transport: up}, logging.New(log))
		logger := logging.NewReporting(log, reports)
		for range 3 {
			logger.Error("replica pass failed", logging.Attr.Set(store.ControlName))
			time.Sleep(time.Minute)
		}
		logger.Error("replica pass failed", logging.Attr.Set(replica.TenantsSet))
		time.Sleep(sentry.Every)
		logger.Error("replica pass failed", logging.Attr.Set(store.ControlName))
		if err := reports.Close(t.Context()); err != nil {
			t.Fatal(err)
		}
		got := up.tag("set", store.ControlName, replica.TenantsSet)
		want := []string{store.ControlName, replica.TenantsSet, store.ControlName}
		if !slices.Equal(got, want) {
			t.Errorf("Sentry got sets %q, want %q", got, want)
		}
	})
}

// After Sentry answers 429, nothing is sent until the time it names, in seconds or as an HTTP date, or for RetryAfter
// when it names none, and for Every at most; a 0 asks for no wait. Each report dropped meanwhile, up to the second
// before, is logged.
func TestAfterSentryAsksForNoMoreNothingIsSentUntilItsTime(t *testing.T) {
	t.Parallel()
	const named = 2 * time.Minute
	for name, tc := range map[string]struct {
		after func(now time.Time) string // the 429's Retry-After; empty: none
		wait  time.Duration              // how long nothing is sent after the 429
	}{
		"in seconds":      {func(time.Time) string { return strconv.Itoa(int(named.Seconds())) }, named},
		"as an HTTP date": {func(now time.Time) string { return now.Add(named).UTC().Format(http.TimeFormat) }, named},
		"no header":       {func(time.Time) string { return "" }, sentry.RetryAfter},
		"0":               {func(time.Time) string { return "0" }, 0},
		"past Every": {
			func(time.Time) string { return strconv.Itoa(int((2 * sentry.Every).Seconds())) }, sentry.Every,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := logtest.New(t)
				header := http.Header{}
				if after := tc.after(time.Now()); after != "" {
					header.Set("Retry-After", after)
				}
				up := &ingest{answer: func(n int) *http.Response {
					if n > 0 {
						return nil
					}
					return &http.Response{StatusCode: http.StatusTooManyRequests, Header: header}
				}}
				reports := sentry.New(project, &http.Client{Transport: up}, logging.New(log))
				logger := logging.NewReporting(log, reports)
				logger.Error("deferred work panicked", logging.Attr.Kind("refused"))
				synctest.Wait() // until the client has sent it
				notSent := 1    // the refused report
				if tc.wait > 0 {
					time.Sleep(tc.wait - time.Second)
					logger.Error("deferred work panicked", logging.Attr.Kind("dropped"))
					synctest.Wait() // until the client has dropped it
					time.Sleep(time.Second)
					notSent++
				}
				logger.Error("deferred work panicked", logging.Attr.Kind("sent"))
				if err := reports.Close(t.Context()); err != nil {
					t.Fatal(err)
				}
				if got, want := up.tag("kind", "refused", "dropped", "sent"), []string{"refused", "sent"}; !slices.Equal(
					got, want) {
					t.Errorf("Sentry got kinds %q, want %q", got, want)
				}
				if n := strings.Count(log.String(), `"msg":"`+sentry.NotSent+`"`); n != notSent {
					t.Errorf("the log says %d reports were not sent, want %d:\n%s", n, notSent, log)
				}
			})
		})
	}
}

// Without SENTRY_DSN the client sends nothing, and closes at once.
func TestWithoutADSNNothingIsSent(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		up := &ingest{}
		reports := sentry.New(config.Reports{}, &http.Client{Transport: up}, logging.New(logtest.New(t)))
		logging.NewReporting(io.Discard, reports).Error("server stopped")
		if err := reports.Close(t.Context()); err != nil || reports.On() || len(up.requests()) > 0 {
			t.Errorf("an unset DSN sent %d reports and closed with %v, want none and nil", len(up.requests()), err)
		}
	})
}

// ingest stands in for Sentry's envelope endpoint: it keeps each request and answers it with answer, or 200 when answer
// is nil or returns nil. httpstub answers only a body it is given whole, and an envelope's event id is random.
type ingest struct {
	answer func(n int) *http.Response // the answer to the nth request, from 0
	mu     sync.Mutex
	sent   []sent
}

// sent is a request the client sent to Sentry.
type sent struct {
	url    string
	header http.Header
	body   []byte
}

func (i *ingest) RoundTrip(req *http.Request) (*http.Response, error) {
	body, err := io.ReadAll(req.Body)
	if err = errors.Join(err, req.Body.Close()); err != nil {
		return nil, err
	}
	i.mu.Lock()
	n := len(i.sent)
	i.sent = append(i.sent, sent{url: req.URL.String(), header: req.Header.Clone(), body: body})
	i.mu.Unlock()
	var res *http.Response
	if i.answer != nil {
		res = i.answer(n)
	}
	if res == nil {
		res = &http.Response{StatusCode: http.StatusOK, Header: http.Header{}}
	}
	res.Body, res.Request = io.NopCloser(strings.NewReader(`{"id":"0"}`)), req
	return res, nil
}

func (i *ingest) requests() []sent {
	i.mu.Lock()
	defer i.mu.Unlock()
	return slices.Clone(i.sent)
}

// tag is the value of the tag key of every event sent, in order, among values; "none" when it is none of them, and
// "unreadable" when the envelope does not read.
func (i *ingest) tag(key string, values ...string) []string {
	var out []string
	for _, r := range i.requests() {
		e, err := read(r.body)
		value := "unreadable"
		if err == nil {
			value = "none"
			for _, v := range values {
				if strings.Contains(e, `"`+key+`":"`+v+`"`) {
					value = v
				}
			}
		}
		out = append(out, value)
	}
	return out
}

// clean fails a body that holds the content, in any of the forms logtest.Holds knows, or any of leaks.
func clean(body []byte, leaks ...string) error {
	if form, holds := logtest.Holds(string(body)); holds {
		return fmt.Errorf("the event holds content, %s:\n%s", form, body)
	}
	for _, leak := range leaks {
		if bytes.Contains(body, []byte(leak)) {
			return fmt.Errorf("the event holds %q:\n%s", leak, body)
		}
	}
	return nil
}

// eventID is how an envelope's header and its event start: the event's id, 32 hex digits.
var eventID = regexp.MustCompile(`^\{"event_id":"[0-9a-f]{32}",`)

// read returns an envelope's event: the envelope is three JSON lines, its header, the item's header, which says it
// holds an event, and the event, whose id the envelope's header names.
func read(body []byte) (string, error) {
	lines := strings.Split(strings.TrimSuffix(string(body), "\n"), "\n")
	switch id := eventID.FindString(lines[0]); {
	case len(lines) != 3:
		return "", fmt.Errorf("the envelope has %d lines, want 3:\n%s", len(lines), body)
	case lines[1] != `{"type":"event"}`:
		return "", fmt.Errorf("the item is %s, want an event", lines[1])
	case id == "" || !json.Valid([]byte(lines[2])) || !strings.HasPrefix(lines[2], id):
		return "", fmt.Errorf("the envelope does not name its event:\n%s", body)
	}
	return lines[2], nil
}
