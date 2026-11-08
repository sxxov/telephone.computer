package sentrytest_test

import (
	"context"
	"errors"
	"io"
	"maps"
	"net/http"
	"strings"
	"testing"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/sentry"
	"telephone.computer/server/sentry/sentrytest"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// project is the Sentry project the test reports to; nothing leaves the process.
var project = config.Reports{
	Endpoint: "https://o0.ingest.us.sentry.io/api/1/envelope/", Key: "0123456789abcdef", Environment: "test",
}

// leak is what the test says no envelope may hold, besides the content.
const leak = "tenants/5f0c9a3e.db"

// envelope is an envelope of one event, which holds held.
func envelope(held string) string {
	const id = `{"event_id":"0123456789abcdef0123456789abcdef"`
	return id + `,"sent_at":"2000-01-01T00:00:00Z"}` + "\n" + `{"type":"event"}` + "\n" + id +
		`,"logentry":{"formatted":"` + held + `"}}` + "\n"
}

// post sends body to the project's endpoint as server/sentry sends an envelope, with extra's headers too.
func post(ctx context.Context, client *http.Client, extra http.Header, body string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, project.Endpoint, strings.NewReader(body))
	if err != nil {
		return err
	}
	maps.Copy(req.Header, extra)
	req.Header.Set("Content-Type", "application/x-sentry-envelope")
	req.Header.Set("X-Sentry-Auth", "Sentry sentry_version=7, sentry_key="+project.Key)
	resp, err := client.Do(req)
	if err != nil {
		return err // the stub's refusal, which it also reports
	}
	return resp.Body.Close()
}

// fingerprinted is the test's own judge of an event: it refuses one with no fingerprint, which every event
// server/sentry sends has.
func fingerprinted(event string) error {
	if !strings.Contains(event, `"fingerprint":[`) {
		return errors.New("it has no fingerprint")
	}
	return nil
}

// What server/sentry sends for a line logged at Error passes Judged, and so Sent, when it holds what the test wants
// and passes the test's judge. An envelope Judged refuses says why: its event holds the content, a header holds a
// leak, it names no event, its event lacks what the test wants, or the judge refuses it.
func TestSentTakesAnEventOnlyWhenItHoldsWhatItMustAndNothingItMayNot(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		send    func(context.Context, *http.Client) error
		refused string // what the refusal says; empty when the envelope is taken
	}{
		"an event server/sentry sends": {send: func(ctx context.Context, client *http.Client) error {
			reports := sentry.New(project, client, logging.New(io.Discard))
			logging.NewReporting(io.Discard, reports).Error("server stopped")
			return reports.Close(ctx)
		}},
		"an event holding the content": {send: func(ctx context.Context, client *http.Client) error {
			return post(ctx, client, nil, envelope("server stopped "+logtest.Sentinel))
		}, refused: "the event holds content"},
		"a header holding a leak": {send: func(ctx context.Context, client *http.Client) error {
			return post(ctx, client, http.Header{"X-File": {leak}}, envelope("server stopped"))
		}, refused: "sent with the header X-File, which holds"},
		"an envelope naming no event": {send: func(ctx context.Context, client *http.Client) error {
			return post(ctx, client, nil, "{}\n{\"type\":\"event\"}\n{}\n")
		}, refused: "the envelope does not name its event"},
		"an event lacking what the test wants": {send: func(ctx context.Context, client *http.Client) error {
			return post(ctx, client, nil, envelope("call failed"))
		}, refused: "the event does not hold"},
		"an event its judge refuses": {send: func(ctx context.Context, client *http.Client) error {
			return post(ctx, client, nil, envelope("server stopped"))
		}, refused: "the event fails its judge: it has no fingerprint"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stubbed := &logtest.T{TB: t}
			client := httpstub.New(stubbed, sentrytest.Judged(project, []string{leak}, sentrytest.Taken, fingerprinted,
				`"logentry":{"formatted":"server stopped"}`))
			sendErr := tc.send(t.Context(), client)
			reported := strings.Join(stubbed.End(), "\n")
			switch {
			case tc.refused == "" && (reported != "" || sendErr != nil):
				t.Errorf("the envelope was refused (%v):\n%s", sendErr, reported)
			case tc.refused != "" && !strings.Contains(reported, tc.refused):
				t.Errorf("the refusal does not say %q:\n%s", tc.refused, reported)
			}
		})
	}
}
