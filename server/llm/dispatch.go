package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"time"

	"telephone.computer/shared/direct"
	"telephone.computer/shared/sensitive"
)

// Sending one logical request, ported from v1's server/common/llm/dispatch.ts without its token buckets and circuit
// breaker: the upload's admission (RFC §7.3) bounds the work in flight before any call, and OpenAI's own 429s are
// retried here.

const (
	// attempts is one request and two retries of a 429 or 5xx; more rarely help, and hold the window.
	attempts = 3
	// The full-jitter backoff of a retry whose answer carried no Retry-After: its first window, and its cap.
	backoffBase = 500 * time.Millisecond
	backoffMax  = 8 * time.Second
	// retryAfterMax is the longest Retry-After waited for; a longer one fails the call, retryable, so the window waits
	// on the device instead of here.
	retryAfterMax = 30 * time.Second
	// errorBodyMax is how much of an error answer is read: enough to find a spend limit's code.
	errorBodyMax = 4 << 10
	// dispatchAnswerMax bounds a Responses answer: the output and its reasoning items, for every task's output cap.
	dispatchAnswerMax = 1 << 20
)

// dispatchExchange is one logical request.
type dispatchExchange struct {
	call        Call
	path        string
	body        []byte
	contentType string
	timeout     time.Duration
	// reserved is the most the request can cost, the usage of one that may have run unreported.
	reserved int64
	// answerMax bounds the 200 answer read.
	answerMax int64
}

// refused is an error answer: the provider ran nothing, so the call cost nothing.
type refused struct {
	failure *Failure
	// again says the same request may succeed now, after the answer's Retry-After, or after a backoff when after is
	// -1.
	again bool
	after time.Duration
}

// dispatch sends x, retrying a 429 or a 5xx, and returns the 200 answer's body. A request that may have run (a timeout
// or a dropped connection after sending, or a 200 whose body is unreadable) is never sent again: it fails with the
// reserved cost as its usage. Any other failure cost nothing.
func (g *Gateway) dispatch(ctx context.Context, x dispatchExchange) ([]byte, costUsage, error) {
	backoff := backoffBase
	for attempt := 0; ; attempt++ {
		answer, refusal, err := g.attempt(ctx, x, attempt)
		if refusal == nil {
			if err != nil {
				return nil, reserveUnknownCost(x.reserved), err
			}
			return answer, costUsage{}, nil
		}
		if !refusal.again || attempt+1 == attempts || refusal.after > retryAfterMax {
			return nil, costUsage{known: true}, refusal.failure
		}
		delay := refusal.after
		if delay < 0 {
			delay = time.Duration(rand.Int64N(int64(backoff)))
			backoff = min(2*backoff, backoffMax)
		}
		if err := wait(ctx, delay); err != nil {
			return nil, costUsage{known: true}, BuildAbortedFailure(err)
		}
	}
}

// authorize gives req the API key, the one place the gateway reveals it. It is a request encoder (scope.Encoders), so
// the content path's rule lets the key go into the header as it is, and follows it anywhere else.
func authorize(req *http.Request, key sensitive.Secret) {
	req.Header.Set("Authorization", "Bearer "+sensitive.RevealSecret(key))
}

// attempt sends x once. It returns the 200 answer; or the error answer, which the provider did not run; or an error,
// with neither, for a request that may have run.
func (g *Gateway) attempt(ctx context.Context, x dispatchExchange, n int) ([]byte, *refused, error) {
	ctx, cancel := context.WithTimeout(ctx, x.timeout)
	defer cancel()
	resp, err := g.post(ctx, x, n)
	if err != nil {
		return nil, nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, readRefusal(resp), nil
	}
	body, err := readAll(resp.Body, x.answerMax)
	if err != nil {
		return nil, nil, describeTransportFailure(ctx, err)
	}
	if int64(len(body)) > x.answerMax {
		return nil, nil, buildFailure(InvalidOutput, true, "too_large")
	}
	return body, nil, nil
}

// post sends x's request, the n'th attempt, and returns the answer, whose body the caller reads and closes. It is the
// one sender (scope.Sender): the request body the encoder wrote goes into the request as it is, with the key authorize
// writes. A request that failed after it may have been sent fails as describeTransportFailure.
func (g *Gateway) post(ctx context.Context, x dispatchExchange, n int) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+x.path, bytes.NewReader(x.body))
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	authorize(req, g.key)
	req.Header.Set("Content-Type", x.contentType)
	req.Header.Set("X-Client-Request-Id", x.call.Key+"."+strconv.Itoa(n))
	resp, err := g.client.Do(req)
	if err != nil {
		return nil, describeTransportFailure(ctx, err)
	}
	return resp, nil
}

// readAll reads at most limit bytes and one more, so a longer body shows, then closes body.
func readAll(body io.ReadCloser, limit int64) ([]byte, error) {
	out, err := io.ReadAll(io.LimitReader(body, limit+1))
	return out, sensitive.WrapErr(errors.Join(err, body.Close()))
}

// describeTransportFailure describes a request that failed after it may have been sent: it may have run, so it is never
// sent again.
func describeTransportFailure(ctx context.Context, err error) *Failure {
	if ctx.Err() != nil {
		return &Failure{Kind: Timeout, Retryable: true, Code: "timeout", cause: sensitive.WrapErr(err)}
	}
	return &Failure{Kind: ProviderError, Retryable: true, Code: "transport", cause: sensitive.WrapErr(err)}
}

// readRefusal reads an error answer. A 429 is a rate limit, asked again, unless its body names a spend limit, which no
// retry passes; a 5xx is asked again; any other status is final.
func readRefusal(resp *http.Response) *refused {
	body, err := readAll(resp.Body, errorBodyMax)
	if err != nil || len(body) > errorBodyMax {
		body = nil // a body cut short names no spend limit: the answer stays a rate limit
	}
	status := resp.StatusCode
	f := &Failure{Status: status, Body: sensitive.NewText(string(body)), Code: "http_" + strconv.Itoa(status)}
	switch {
	case status == http.StatusTooManyRequests:
		if code, ok := findSpendLimit(body); ok {
			f.Kind, f.Retryable, f.Code = SpendLimited, true, code
			return &refused{failure: f}
		}
		f.Kind, f.Retryable = RateLimited, true
	case status >= http.StatusInternalServerError:
		f.Kind, f.Retryable = ProviderError, true
	default:
		f.Kind = ProviderError
		return &refused{failure: f}
	}
	return &refused{failure: f, again: true, after: retryAfter(resp.Header)}
}

// spendCodes are the codes OpenAI answers a limit on spend with, rather than on rate, as its troubleshooting page
// documents them ("Troubleshooting API rate limits and 429 errors", help.openai.com/en/articles/5955604). Any other 429
// is a rate limit; a spend code an answer shows joins the list.
var spendCodes = []string{"insufficient_quota", "credit_balance_exhausted"}

// findSpendLimit returns the spend-limit code a 429's body names, in its error's code or type: one of spendCodes, never
// the body's text.
func findSpendLimit(body []byte) (string, bool) {
	var answer struct {
		Error struct {
			Code json.RawMessage `json:"code"`
			Type json.RawMessage `json:"type"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &answer) != nil {
		return "", false
	}
	for _, raw := range []json.RawMessage{answer.Error.Code, answer.Error.Type} {
		var code string
		if json.Unmarshal(raw, &code) != nil {
			continue
		}
		if i := slices.Index(spendCodes, code); i >= 0 {
			return spendCodes[i], true
		}
	}
	return "", false
}

// retryAfter is how long an answer asks to wait, from OpenAI's retry-after-ms, or else the standard Retry-After
// (direct.RetryAfter: seconds, or an HTTP date), or -1.
func retryAfter(header http.Header) time.Duration {
	if ms, err := strconv.ParseFloat(header.Get("Retry-After-Ms"), 64); err == nil && ms >= 0 {
		return time.Duration(ms * float64(time.Millisecond))
	}
	return direct.RetryAfter(header)
}
