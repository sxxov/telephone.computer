package sentry

import (
	"log/slog"
	"net/http"

	"telephone.computer/server/config"
)

// RetryAfter is how long the client sends nothing after a 429 that names no time.
const RetryAfter = retryAfter

// StartUntrimmed returns New in a binary whose build harden.CheckBuildTrimmed refuses with refusal.
func StartUntrimmed(reports config.Reports, httpClient *http.Client, logger *slog.Logger, refusal error) (
	*Client, error,
) {
	return startClient(reports, httpClient, logger, func() error { return refusal })
}
