package llm

import (
	"errors"

	"telephone.computer/shared/sensitive"
)

// Kind is how a call ended.
type Kind string

// The kinds. A call ends OK, or fails as one of the others.
const (
	OK Kind = "ok"
	// Refused: the model refused, or a content filter stopped it. Another sample may answer, so a caller may ask once
	// more at once, as v1's pipeline did. It is not Retryable: a later run of the same input is no likelier to answer.
	Refused Kind = "refused"
	// InvalidOutput: an answer arrived but is unusable: malformed, off its schema, or cut short.
	InvalidOutput Kind = "invalid_output"
	// Timeout: no answer within the task's timeout, or the caller gave up. The request may have run.
	Timeout Kind = "timeout"
	// RateLimited: OpenAI refused for its rate limit, and kept refusing through the retries.
	RateLimited Kind = "rate_limited"
	// SpendLimited: OpenAI refused for the project's spend limit (C141). Nothing is retried until the owner raises
	// it, so the caller holds the work and answers with a retry time (C143).
	SpendLimited Kind = "spend_limited"
	// ProviderError: OpenAI failed, or refused the request as malformed.
	ProviderError Kind = "provider_error"
)

// Failure is a call that returned no usable answer. Its text is its kind and a fixed code, never what the provider
// said: that is Body, which may echo the input.
type Failure struct {
	Kind Kind
	// Retryable says asking again later may succeed.
	Retryable bool
	// Code is a content-free reason: http_503, envelope, schema, a spend limit's code.
	Code string
	// Status is the provider's HTTP status, when it answered with an error.
	Status int
	// Body is the provider's error answer, bounded.
	Body sensitive.Text
	// cause is what failed beneath, wrapped (causeOf), or nil.
	cause *sensitive.Err
}

// Error implements error.
func (f *Failure) Error() string { return "llm: " + string(f.Kind) + " (" + f.Code + ")" }

// Unwrap is the failure's cause, a sensitive.Err, for errors.Is: a context's deadline, a dropped connection.
func (f *Failure) Unwrap() error {
	if f.cause == nil {
		return nil // no typed nil: a Failure without a cause wraps nothing
	}
	return f.cause
}

// causeOf is err wrapped as a Failure's cause, or nil for a nil err.
func causeOf(err error) *sensitive.Err {
	cause, _ := sensitive.NewErr(err).(*sensitive.Err)
	return cause
}

// KindOf is how err ended a call: its Failure's kind, or ProviderError for any other error.
func KindOf(err error) Kind {
	var f *Failure
	if errors.As(err, &f) {
		return f.Kind
	}
	if err == nil {
		return OK
	}
	return ProviderError
}

// Aborted is the failure of work its caller gave up on before an answer: a timeout that may pass when the work runs
// again, whose cause is why, such as the caller's context's error.
func Aborted(cause error) *Failure {
	return &Failure{Kind: Timeout, Retryable: true, Code: "aborted", cause: causeOf(cause)}
}

func fail(kind Kind, retryable bool, code string) *Failure {
	return &Failure{Kind: kind, Retryable: retryable, Code: code}
}
