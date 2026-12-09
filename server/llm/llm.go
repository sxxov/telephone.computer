// Package llm is the server's one OpenAI client (RFC §7.5): the prompts and their revisions, the task registry
// (model, effort, caps and timeouts per task), structured outputs, retries of what the provider did not run, and one
// usage record per call. It talks to OpenAI over net/http alone: every request sends store: false and nothing uses
// the Files API (NF-1), so no SDK, and no SDK's logging, sits on the content path.
//
// Content enters as shared/sensitive values and is revealed only into a request body, by encode and encodeForm. An
// answer is decoded here, at the boundary, into typed outputs; a failure is a *Failure, whose text names its kind
// and a fixed code, never what the provider said. Any other error that leaves the package is a sensitive.Err.
package llm

import (
	"context"
	"net/http"
	"time"

	"telephone.computer/shared/direct"
	"telephone.computer/shared/sensitive"
)

// Task names one kind of model call.
type Task string

const (
	ExtractWindow        Task = "extract_window"
	ClassifyReplyability Task = "classify_replyability"
	DescribeMedia        Task = "describe_media"
	GenerateSuggestion   Task = "generate_suggestion"
	// JudgeSuggestions is the evals' judge of generate_suggestion's options; no product path calls it.
	JudgeSuggestions Task = "judge_suggestions"
	Embed            Task = "embed"
	Transcribe       Task = "transcribe"
)

// Languages are the languages the product understands (C60), as ISO 639-1 codes: what transcription is hinted at, and
// what the evals' datasets are written in.
var Languages = []string{"en", "zh", "ms"}

// baseURL is OpenAI's API; tests answer it through shared/harness/stub.
const baseURL = "https://api.openai.com/v1/"

// Call names one gateway call, content-free: the tenant it is made for and an idempotency key, which every request it
// sends carries as X-Client-Request-Id, so OpenAI's support can trace a call that timed out here.
type Call struct {
	Tenant string
	Key    string
}

// Usage is one call's usage record (usage_ledger): what it cost, or, when the provider's usage is unknown (a timeout
// after sending, an unusable answer), the most it could have cost.
type Usage struct {
	Tenant  string
	Task    Task
	Model   string
	Outcome FailureKind
	// Known says the provider reported the tokens; otherwise CostMicros is the cost reserved before sending.
	Known           bool
	InputTokens     int64
	CachedTokens    int64
	OutputTokens    int64
	ReasoningTokens int64
	CostMicros      int64
}

// Ledger receives each call's usage as the call returns, failed calls included: a call can cost money and still
// fail.
type Ledger func(context.Context, Usage)

// Gateway makes model calls. It holds no state between calls.
type Gateway struct {
	client *http.Client
	key    sensitive.Secret
	ledger Ledger
	// dims is the width every embedding is asked for and checked against.
	dims int
}

// New returns a gateway that sends through a copy of client with the API key, which it reveals only into a request's
// header (authorize), and records usage to ledger. The copy follows no redirect: OpenAI sends none, and a request body
// is never resent elsewhere. The client carries its Transport, as boundary holds every client to: NewTransport's, or
// a test's stub.
func New(client *http.Client, key sensitive.Secret, ledger Ledger) *Gateway {
	own := *client
	own.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Gateway{client: &own, key: key, ledger: ledger, dims: EmbedDims}
}

// connectTimeout is how long the gateway's transport tries to connect: half the shortest call's timeout
// (embedTimeout's), so a host that does not answer fails the call as a transport failure with time to spare, not as a
// timeout once DefaultTransport's longer connect has spent all of it.
const connectTimeout = embedTimeout / 2

// NewTransport returns the gateway's connection to OpenAI, for the client its caller hands New: shared/direct's, with
// no proxy, whatever the environment says, giving up connecting after connectTimeout, and with connections enough for
// the calls it makes at once to one host.
func NewTransport() *http.Transport {
	t := direct.MakeHasty(connectTimeout)
	t.MaxIdleConns, t.MaxIdleConnsPerHost = 64, 64
	return t
}

func wait(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return sensitive.WrapErr(context.Cause(ctx))
	}
}

// ReadRevision returns the model and the prompt revision a structured task's calls use, for extraction results and
// cache keys.
func (g *Gateway) ReadRevision(task Task) (model, prompt string) {
	return findStructuredTask(task).model, findPrompt(task).revision
}

// DescribeEmbedding returns the model and width every Embed call returns vectors for.
func (g *Gateway) DescribeEmbedding() (model string, dims int) { return embedModel, g.dims }

func (g *Gateway) recordUsage(ctx context.Context, call Call, task Task, model string, outcome FailureKind,
	usage costUsage,
) {
	g.ledger(ctx, Usage{
		Tenant: call.Tenant, Task: task, Model: model, Outcome: outcome, Known: usage.known,
		InputTokens: usage.input, CachedTokens: usage.cached, OutputTokens: usage.output,
		ReasoningTokens: usage.reasoning, CostMicros: usage.cost,
	})
}
