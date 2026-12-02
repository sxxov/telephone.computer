package sentry

import (
	"log/slog"
	"net/http"

	"telephone.computer/server/config"
)

// RetryAfter is how long the client sends nothing after a 429 that names no time.
const RetryAfter = retryAfter

// MakeUntrimmed returns New in a binary whose build harden.Trimmed refuses with refusal.
func MakeUntrimmed(reports config.Reports, httpClient *http.Client, logger *slog.Logger, refusal error) (*Client, error) {
	return start(reports, httpClient, logger, func() error { return refusal })
}
