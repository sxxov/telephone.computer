// Package sentry sends the server's error reports to a Sentry project (RFC §7.10, C111). The logger hands it each
// Error line as a logging.Report, which holds only what NF-12 lets leave the machine, and it builds each event from the
// report field by field, so nothing else reaches Sentry: no request, header, body, user, address, server name, module
// list, local variable or error text. It is a client of Sentry's envelope endpoint of its own, not Sentry's SDK, whose
// integrations add such fields by default and would need a scrubber to take them out again.
//
// It sends in the background, from a queue of queueSize reports, so a line is never held up by its report, and drops a
// report the queue has no room for. A report like one queued within Every (the same message, transaction, tags, panic
// type and innermost frame) is dropped too: a condition logged every alert.Every while it lasts, as server/alert's are,
// costs one event per Every of the free plan's quota, and Sentry still sees it recur. After Sentry answers 429 it sends
// nothing until the time Sentry names, in seconds or as an HTTP date (direct.RetryAfter), or for retryAfter when it
// names none, and for Every at most: a longer silence would hide every new error past the time a recurring one waits.
package sentry

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"telephone.computer/server/config"
	"telephone.computer/server/harden"
	"telephone.computer/shared/direct"
	"telephone.computer/shared/logging"
)

const (
	// Every is how long a report like one already queued waits before it is sent again.
	Every = time.Hour
	// Timeout bounds a request to Sentry.
	Timeout = 10 * time.Second
	// queueSize bounds the reports waiting to be sent. Sentry's free plan takes about 5,000 errors a month, seven an
	// hour, so a burst beyond this is a storm whose reports Every would mostly drop anyway.
	queueSize = 16
	// retryAfter is how long to send nothing after a 429 that names no time.
	retryAfter = time.Minute
	// client names this client to Sentry.
	client = "telephone-computer-server/1"
	// NotSent is the message of a report Sentry did not take, which the restore drill finds in its log.
	NotSent = "error report not sent"
)

// errLimited reports a report dropped while Sentry asks for no more.
var errLimited = errors.New("sentry asked for no more reports yet")

// Client sends error reports to a Sentry project. Its Report is a logging.Reporter.
type Client struct {
	reports config.Reports
	http    *http.Client
	logger  *slog.Logger
	queue   chan logging.Report
	done    chan struct{}

	mu     sync.Mutex
	closed bool
	queued map[string]time.Time // when a report with each fingerprint was last queued
	quiet  time.Time            // when Sentry takes reports again after a 429
}

// New returns a client sending to the project reports names, through httpClient, logging what it fails to send to
// logger, which should not report to it. With reports off (no SENTRY_DSN), it sends nothing and starts nothing. With
// them on, it fails, and there is no client, unless the binary was built with -trimpath (harden.Trimmed): a report
// names each frame's file as the build printed it.
func New(reports config.Reports, httpClient *http.Client, logger *slog.Logger) (*Client, error) {
	return start(reports, httpClient, logger, harden.CheckBuildTrimmed)
}

// start is New, with trimmed checking the build.
func start(
	reports config.Reports, httpClient *http.Client, logger *slog.Logger, trimmed func() error,
) (*Client, error) {
	c := &Client{
		reports: reports, http: httpClient, logger: logger,
		queue: make(chan logging.Report, queueSize), done: make(chan struct{}), queued: map[string]time.Time{},
	}
	if !c.IsOn() {
		c.closed = true
		close(c.done)
		return c, nil
	}
	if err := trimmed(); err != nil {
		return nil, err
	}
	go c.send()
	return c, nil
}

// IsOn reports whether c sends reports: whether its project's reports are on.
func (c *Client) IsOn() bool { return c.reports.IsOn() }

// Report queues r to be sent, unless one like it was queued within Every, the queue is full, or c is closed. It never
// waits.
func (c *Client) Report(r logging.Report) {
	key := formatFingerprint(r)
	now := time.Now()
	c.mu.Lock()
	defer c.mu.Unlock()
	if last, ok := c.queued[key]; c.closed || ok && now.Sub(last) < Every {
		return
	}
	select {
	case c.queue <- r:
		c.queued[key] = now
	default:
	}
}

// Close stops taking reports and waits until those queued are sent, or ctx ends.
func (c *Client) Close(ctx context.Context) error {
	c.mu.Lock()
	if !c.closed {
		c.closed = true
		close(c.queue)
	}
	c.mu.Unlock()
	select {
	case <-c.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (c *Client) send() {
	defer close(c.done)
	for r := range c.queue {
		if err := c.post(r); err != nil {
			c.logger.Warn(NotSent, logging.Attr.LogErr(err))
		}
	}
}

// post sends r as an event envelope.
func (c *Client) post(r logging.Report) error {
	c.mu.Lock()
	quiet := c.quiet
	c.mu.Unlock()
	if time.Now().Before(quiet) {
		return errLimited
	}
	body, err := encodeEnvelope(r, c.reports.Environment)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.reports.Endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-sentry-envelope")
	req.Header.Set("X-Sentry-Auth", "Sentry sentry_version=7, sentry_client="+client+", sentry_key="+c.reports.Key)
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	if err := res.Body.Close(); err != nil {
		return err
	}
	switch {
	case res.StatusCode == http.StatusTooManyRequests:
		wait := direct.RetryAfter(res.Header)
		if wait < 0 {
			wait = retryAfter
		}
		wait = min(wait, Every)
		c.mu.Lock()
		c.quiet = time.Now().Add(wait)
		c.mu.Unlock()
		return errLimited
	case res.StatusCode/100 != 2:
		return fmt.Errorf("sentry answered %d", res.StatusCode)
	}
	return nil
}

// formatFingerprint says which reports are alike: the same message, transaction, tags, panic type and innermost frame.
func formatFingerprint(r logging.Report) string {
	parts := append([]string{r.Message(), r.Transaction(), r.Exception()}, tagParts(r)...)
	if frames := r.CloneFrames(); len(frames) > 0 {
		parts = append(parts, frames[0].String())
	}
	return strings.Join(parts, "\x00")
}

// tagParts are r's tags as key=value, in key order: what tells alike reports apart beside the message, in
// formatFingerprint and in the fingerprint Sentry groups events by.
func tagParts(r logging.Report) []string {
	tags := r.CloneTags()
	parts := make([]string, 0, len(tags))
	for _, k := range slices.Sorted(maps.Keys(tags)) {
		parts = append(parts, k+"="+tags[k])
	}
	return parts
}

// event is a Sentry event: every field it may carry is here, and none other is ever sent.
type event struct {
	EventID     string            `json:"event_id"`
	Timestamp   string            `json:"timestamp"`
	Platform    string            `json:"platform"`
	Level       string            `json:"level"`
	Logger      string            `json:"logger"`
	LogEntry    logEntry          `json:"logentry"`
	Transaction string            `json:"transaction,omitempty"`
	Environment string            `json:"environment"`
	Tags        map[string]string `json:"tags,omitempty"`
	Extra       map[string]int64  `json:"extra,omitempty"`
	Fingerprint []string          `json:"fingerprint"`
	Exception   *exceptions       `json:"exception,omitempty"`
}

type logEntry struct {
	Formatted string `json:"formatted"`
}

type exceptions struct {
	Values []exception `json:"values"`
}

type exception struct {
	Type       string     `json:"type"`
	Value      string     `json:"value"`
	Stacktrace stacktrace `json:"stacktrace"`
}

type stacktrace struct {
	Frames []frame `json:"frames"`
}

type frame struct {
	Function string `json:"function"`
	Filename string `json:"filename"`
	Lineno   int    `json:"lineno,omitempty"`
	InApp    bool   `json:"in_app"`
}

// encodeEnvelope returns r as an event in an envelope: the envelope's header, the item's header, then the event, a JSON
// line each.
func encodeEnvelope(r logging.Report, environment string) ([]byte, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return nil, err
	}
	e := event{
		EventID: hex.EncodeToString(id[:]), Timestamp: r.Time().UTC().Format(time.RFC3339Nano), Platform: "go",
		Level: "error", Logger: "server", LogEntry: logEntry{r.Message()}, Transaction: r.Transaction(),
		Environment: environment, Tags: r.CloneTags(), Extra: r.CloneExtra(),
		Fingerprint: append([]string{"{{ default }}", r.Message(), r.Transaction()}, tagParts(r)...),
	}
	if frames := r.CloneFrames(); r.Exception() != "" || len(frames) > 0 {
		x := exception{Type: r.Exception(), Value: r.Message()}
		if x.Type == "" {
			x.Type = r.Message()
		}
		for _, f := range slices.Backward(frames) { // Sentry lists the outermost frame first
			x.Stacktrace.Frames = append(x.Stacktrace.Frames, frame{
				Function: f.Function, Filename: f.File, Lineno: f.Line,
				InApp: strings.HasPrefix(f.Function, "telephone.computer/"),
			})
		}
		e.Exception = &exceptions{[]exception{x}}
	}
	var b bytes.Buffer
	enc := json.NewEncoder(&b) // each Encode ends its line
	err := errors.Join(
		enc.Encode(map[string]string{"event_id": e.EventID, "sent_at": time.Now().UTC().Format(time.RFC3339Nano)}),
		enc.Encode(map[string]string{"type": "event"}),
		enc.Encode(e))
	return b.Bytes(), err
}
