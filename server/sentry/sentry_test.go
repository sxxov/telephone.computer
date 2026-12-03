package sentry_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/config"
	"telephone.computer/server/harness/collector"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
)

// project is collector's project, whose events the tests read as staging-v3's.
var project = config.Reports{
	Endpoint: collector.Project.Endpoint, Key: collector.Project.Key, Environment: "staging-v3",
}

// tenantFile is a tenant file a failed call's error names, which no event may hold.
const tenantFile = "tenants/5f0c9a3e.db"

// leaks are what no event holds besides the content: the tenant file, the error's text, the caller's address and its
// credential's scheme.
var leaks = []string{tenantFile, "disk I/O", "127.0.0.1", "Bearer"}

// taken is Sentry's answer to an envelope it takes.
var taken = collector.Taken

// answerSent returns the exchange of an envelope the project's endpoint takes, holding each of want and none of leaks
// (collector.ExpectSent), answered with answer.
func answerSent(answer stub.Response, want ...string) stub.Exchange {
	return collector.ExpectSent(project, leaks, answer, want...)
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
				panic(errors.New(sink.Sentinel + tenantFile))
			},
			[][]string{{
				`"logentry":{"formatted":"` + logging.Panicked + `"}`, procedure,
				`"exception":{"values":[{"type":"*errors.errorString"`,
				// mise's GOFLAGS passes -trimpath, so a frame's file is its import path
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
			log := sink.New(t)
			var events []stub.Exchange
			for _, want := range tc.events {
				events = append(events, answerSent(taken, want...))
			}
			reports, err := sentry.New(project, stub.New(t, events...), logging.New(log))
			if err != nil {
				t.Fatal(err)
			}
			authorized := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
				return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
					req.Header().Set("Authorization", "Bearer "+sink.Sentinel)
					return next(ctx, req)
				}
			})
			ts, client := endpoint.ServeState(logging.MakeReporting(log, reports), tc.call,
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
		log := sink.New(t)
		up := stub.New(t, answerSent(taken, tag("set", store.ControlFile)), answerSent(taken, tag("set", replica.TenantsSet)),
			answerSent(taken, tag("set", store.ControlFile)))
		reports, err := sentry.New(project, up, logging.New(log))
		if err != nil {
			t.Fatal(err)
		}
		logger := logging.MakeReporting(log, reports)
		for range 3 {
			logger.Error("replica pass failed", logging.Attr.LogSet(store.ControlFile))
			time.Sleep(time.Minute)
		}
		logger.Error("replica pass failed", logging.Attr.LogSet(replica.TenantsSet))
		time.Sleep(sentry.Every)
		logger.Error("replica pass failed", logging.Attr.LogSet(store.ControlFile))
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
				log := sink.New(t)
				limited := stub.Response{Status: http.StatusTooManyRequests, Header: http.Header{}}
				if after := tc.after(time.Now()); after != "" {
					limited.Header.Set("Retry-After", after)
				}
				// The dropped report, were it sent meanwhile, would pass neither exchange's check, which fails the
				// test.
				up := stub.New(t, answerSent(limited, tag("set", "refused")), answerSent(taken, tag("set", "sent")))
				reports, err := sentry.New(project, up, logging.New(log))
				if err != nil {
					t.Fatal(err)
				}
				logger := logging.MakeReporting(log, reports)
				logger.Error("deferred work panicked", logging.Attr.LogSet("refused"))
				synctest.Wait() // until the client has sent it
				notSent := 1    // the refused report
				if tc.wait > 0 {
					time.Sleep(tc.wait - time.Second)
					logger.Error("deferred work panicked", logging.Attr.LogSet("dropped"))
					synctest.Wait() // until the client has dropped it
					time.Sleep(time.Second)
					notSent++
				}
				logger.Error("deferred work panicked", logging.Attr.LogSet("sent"))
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

// With SENTRY_DSN set, a binary built without -trimpath gets no client: New fails with
// harden.CheckBuildTrimmed's refusal, so no report names where the building machine keeps each file.
func TestWithADSNABuildWithoutTrimpathGetsNoClient(t *testing.T) {
	t.Parallel()
	refusal := errors.New("built without -trimpath")
	reports, err := sentry.StartUntrimmed(project, stub.New(t), logging.New(sink.New(t)), refusal)
	if reports != nil || !errors.Is(err, refusal) {
		t.Errorf("a build without -trimpath got a client: %t, with %v; want none, and %v", reports != nil, err, refusal)
	}
}

// Without SENTRY_DSN the client sends nothing, and closes at once. It never fails to start, whatever the build.
func TestWithoutADSNNothingIsSent(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		reports, err := sentry.New(config.Reports{}, stub.New(t), logging.New(sink.New(t)))
		if err != nil {
			t.Fatal(err)
		}
		logging.MakeReporting(io.Discard, reports).Error("server stopped")
		if err := reports.Close(t.Context()); err != nil || reports.IsOn() {
			t.Errorf("an unset DSN closed with %v, on: %v; want nil, and off", err, reports.IsOn())
		}
	})
}
