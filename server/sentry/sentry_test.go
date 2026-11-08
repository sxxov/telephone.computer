package sentry_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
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
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// project is the Sentry project the tests report to; nothing leaves the process.
var project = config.Reports{
	Endpoint: "https://o0.ingest.us.sentry.io/api/1/envelope/", Key: "0123456789abcdef", Environment: "staging-v3",
}

// tenantFile is a tenant file a failed call's error names, which no event may hold.
const tenantFile = "tenants/5f0c9a3e.db"

// leaks are what no event holds besides the content: the tenant file, the error's text, the caller's address and its
// credential's scheme.
var leaks = []string{tenantFile, "disk I/O", "127.0.0.1", "Bearer"}

// taken is Sentry's answer to an envelope it takes.
var taken = httpstub.Response{Status: http.StatusOK}

// sent is the exchange of an envelope Sentry's endpoint takes, with the project's key, answered with answer. An
// envelope's event id and sent time are new on every send, so its event is checked rather than matched: it holds each
// of want, and neither it nor any header holds the content or any of leaks. A refusal names the header, never its
// value, which may be a credential.
func sent(answer httpstub.Response, want ...string) httpstub.Exchange {
	return httpstub.Checked(http.MethodPost, project.Endpoint, func(header http.Header, body []byte) error {
		if kind := header.Get("Content-Type"); kind != "application/x-sentry-envelope" {
			return fmt.Errorf("sent with Content-Type %q, want application/x-sentry-envelope", kind)
		}
		if !strings.Contains(header.Get("X-Sentry-Auth"), "sentry_key="+project.Key) {
			return errors.New("sent with no sentry_key for the project")
		}
		for name, values := range header {
			if what := leaked(strings.Join(values, "\n")); what != "" {
				return fmt.Errorf("sent with the header %s, which holds %s", name, what)
			}
		}
		if what := leaked(string(body)); what != "" {
			return fmt.Errorf("the event holds %s:\n%s", what, body)
		}
		e, err := read(body)
		if err != nil {
			return err
		}
		for _, line := range want {
			if !strings.Contains(e, line) {
				return fmt.Errorf("the event does not hold %s:\n%s", line, e)
			}
		}
		return nil
	}, answer)
}

// tag is how an event holds the tag key with value.
func tag(key, value string) string { return fmt.Sprintf("%q:%q", key, value) }

// A call that panics, carrying content in its value and a header, and a call that fails with an error naming a tenant
// file, each reach Sentry as events: the procedure as their transaction, the error's code, and the panic's type and
// frames. No event holds the content, the file, the error's text or anything of the request. Each event's lines are
// checked as the log's are, by what they hold.
func TestAFailedCallReachesSentryWithoutItsContent(t *testing.T) {
	t.Parallel()
	procedure := `"transaction":"` + apiv1connect.StateServiceGetStateProcedure + `","environment":"staging-v3"`
	for name, tc := range map[string]struct {
		call   func(context.Context) (*apiv1.GetStateResponse, error)
		events [][]string // each event's lines, sent in any order
	}{
		"a panic": {
			func(context.Context) (*apiv1.GetStateResponse, error) {
				panic(errors.New(logtest.Sentinel + tenantFile))
			},
			[][]string{{
				`"logentry":{"formatted":"` + logging.Panicked + `"}`, procedure,
				`"exception":{"values":[{"type":"*errors.errorString"`,
				// tests build without -trimpath, and a frame's file is still its import path
				`{"function":"telephone.computer/server/sentry_test.TestAFailedCallReachesSentryWithoutItsContent.func`,
				`"filename":"telephone.computer/server/sentry/sentry_test.go","lineno":`, `"in_app":true}`,
			}, {`"logentry":{"formatted":"call failed"}`, procedure, `"tags":{"code":"internal"}`}},
		},
		"an error the server caused": {
			func(context.Context) (*apiv1.GetStateResponse, error) {
				return nil, fmt.Errorf("select from %s: %w", tenantFile, errors.New("disk I/O error"))
			},
			[][]string{{`"logentry":{"formatted":"call failed"}`, procedure, `"tags":{"code":"unknown"}`}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := logtest.New(t)
			var events []httpstub.Exchange
			for _, want := range tc.events {
				events = append(events, sent(taken, want...))
			}
			reports := sentry.New(project, httpstub.New(t, events...), logging.New(log))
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
		})
	}
}

// A condition logged every minute while it lasts costs one event per sentry.Every: a report like one queued within
// sentry.Every is dropped, one unlike it is not, and sentry.Every on it is sent again.
func TestAReportLikeOneQueuedWithinEveryIsDropped(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		up := httpstub.New(t, sent(taken, tag("set", store.ControlName)), sent(taken, tag("set", replica.TenantsSet)),
			sent(taken, tag("set", store.ControlName)))
		reports := sentry.New(project, up, logging.New(log))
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
				limited := httpstub.Response{Status: http.StatusTooManyRequests, Header: http.Header{}}
				if after := tc.after(time.Now()); after != "" {
					limited.Header.Set("Retry-After", after)
				}
				// The dropped report, were it sent meanwhile, would pass neither exchange's check, which fails the test.
				up := httpstub.New(t, sent(limited, tag("kind", "refused")), sent(taken, tag("kind", "sent")))
				reports := sentry.New(project, up, logging.New(log))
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
		reports := sentry.New(config.Reports{}, httpstub.New(t), logging.New(logtest.New(t)))
		logging.NewReporting(io.Discard, reports).Error("server stopped")
		if err := reports.Close(t.Context()); err != nil || reports.On() {
			t.Errorf("an unset DSN closed with %v, on: %v; want nil, and off", err, reports.On())
		}
	})
}

// leaked is what text holds that nothing sent to Sentry may: the content, in any form logtest.Holds finds, or one of
// leaks, quoted. It is empty when text holds neither.
func leaked(text string) string {
	if form, holds := logtest.Holds(text); holds {
		return "content, " + form
	}
	for _, leak := range leaks {
		if strings.Contains(text, leak) {
			return strconv.Quote(leak)
		}
	}
	return ""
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
