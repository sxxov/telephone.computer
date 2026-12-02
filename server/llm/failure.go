package llm

import (
	"errors"

	"telephone.computer/shared/sensitive"
)

// FailureKind is how a call ended.
type FailureKind string

// The kinds. A call ends OK, or fails as one of the others.
const (
	OK FailureKind = "ok"
	// Refused: the model refused, or a content filter stopped it. Another sample may answer, so a caller may ask once
	// more at once, as v1's pipeline did. It is not Retryable: a later run of the same input is no likelier to answer.
	Refused FailureKind = "refused"
	// InvalidOutput: an answer arrived but is unusable: malformed, off its schema, or cut short.
	InvalidOutput FailureKind = "invalid_output"
	// Timeout: no answer within the task's timeout, or the caller gave up. The request may have run.
	Timeout FailureKind = "timeout"
	// RateLimited: OpenAI refused for its rate limit, and kept refusing through the retries.
	RateLimited FailureKind = "rate_limited"
	// SpendLimited: OpenAI refused for the project's spend limit (C141). Nothing is retried until the owner raises
	// it, so the caller holds the work and answers with a retry time (C143).
	SpendLimited FailureKind = "spend_limited"
	// ProviderError: OpenAI failed, or refused the request as malformed.
	ProviderError FailureKind = "provider_error"
)

// Failure is a call that returned no usable answer. Its text is its kind and a fixed code, never what the provider
// said: that is Body, which may echo the input.
type Failure struct {
	Kind FailureKind
	// Retryable says asking again later may succeed.
	Retryable bool
	// Code is a content-free reason: http_503, envelope, schema, a spend limit's code.
	Code string
	// Status is the provider's HTTP status, when it answered with an error.
	Status int
	// Body is the provider's error answer, bounded.
	Body sensitive.Text
	// cause is what failed beneath, a sensitive.Err; the sensitive analyzer's error rule holds every assignment to it.
	cause error
}

// Error implements error.
func (f *Failure) Error() string { return "llm: " + string(f.Kind) + " (" + f.Code + ")" }

// Unwrap is the failure's cause, a sensitive.Err, for errors.Is: a context's deadline, a dropped connection.
func (f *Failure) Unwrap() error { return f.cause }

// ReadFailureKind is how err ended a call: its Failure's kind, or ProviderError for any other error.
func ReadFailureKind(err error) FailureKind {
	var f *Failure
	if errors.As(err, &f) {
		return f.Kind
	}
	if err == nil {
		return OK
	}
	return ProviderError
}

// BuildAbortedFailure is the failure of work its caller gave up on before an answer: a timeout that may pass when the
// work runs again, whose cause is why, such as the caller's context's error.
func BuildAbortedFailure(cause error) *Failure {
	return &Failure{Kind: Timeout, Retryable: true, Code: "aborted", cause: sensitive.WrapErr(cause)}
}

func buildFailure(kind FailureKind, retryable bool, code string) *Failure {
	return &Failure{Kind: kind, Retryable: retryable, Code: code}
}
