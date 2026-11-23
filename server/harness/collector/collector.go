// Package collector checks what server/sentry sends, in any package's tests: ExpectSent is the exchange of an envelope
// Sentry's endpoint takes, which stub.New answers, judged by what its event holds and by what neither the event nor
// a header may hold, and ExpectJudged also by the test's own judge.
package collector

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"telephone.computer/server/config"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
)

// Project is the Sentry project a test reports to: its endpoint is Sentry's own, which only stub.New answers in a
// test, so nothing leaves the process. A test whose events must name another environment sets its own.
var Project = config.Reports{
	Endpoint: "https://o0.ingest.us.sentry.io/api/1/envelope/", Key: "0123456789abcdef", Environment: "test",
}

// Taken is Sentry's answer to an envelope it takes.
var Taken = stub.Response{Status: http.StatusOK}

// ExpectSent is the exchange of an envelope project's endpoint takes, with the project's key, answered with answer. An
// envelope's event id and sent time are new on every send, so its event is checked rather than matched: it holds each
// of want, and neither it nor any header holds the content, in any form sink.FindSentinel finds, or any of leaks. A
// refusal names the header, never its value, which may be a credential.
func ExpectSent(project config.Reports, leaks []string, answer stub.Response, want ...string) stub.Exchange {
	return ExpectJudged(project, leaks, answer, func(string) error { return nil }, want...)
}

// ExpectJudged is the exchange Sent is, whose event judge must pass too, once it holds each of want: judge gets the
// event's JSON line, and judges what holding lines cannot, such as every key the event has.
func ExpectJudged(project config.Reports, leaks []string, answer stub.Response, judge func(event string) error,
	want ...string,
) stub.Exchange {
	return stub.Expect(http.MethodPost, project.Endpoint, func(header http.Header, body []byte) error {
		if kind := header.Get("Content-Type"); kind != "application/x-sentry-envelope" {
			return fmt.Errorf("sent with Content-Type %q, want application/x-sentry-envelope", kind)
		}
		if !strings.Contains(header.Get("X-Sentry-Auth"), "sentry_key="+project.Key) {
			return errors.New("sent with no sentry_key for the project")
		}
		for name, values := range header {
			if what := findLeak(strings.Join(values, "\n"), leaks); what != "" {
				return fmt.Errorf("sent with the header %s, which holds %s", name, what)
			}
		}
		if what := findLeak(string(body), leaks); what != "" {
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
		if err := judge(e); err != nil {
			return fmt.Errorf("the event fails its judge: %w:\n%s", err, e)
		}
		return nil
	}, answer)
}

// findLeak is what text holds that nothing sent to Sentry may: the content, in any form sink.FindSentinel finds, or one
// of leaks, quoted. It is empty when text holds neither.
func findLeak(text string, leaks []string) string {
	if form, holds := sink.FindSentinel(text); holds {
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
