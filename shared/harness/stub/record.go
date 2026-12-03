package stub

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

// publicHeaders are the only request headers whose values are no secret. A cassette keeps no request header, and the
// recorder takes every other one's value, and its last word, such as the token after an auth scheme, for a
// credential, which it replaces wherever an upstream echoes it: in a URL, a body or a kept header.
var publicHeaders = []string{"Content-Type", "Accept", "Content-Length", "User-Agent"}

// shortestCredential is the length under which a header's value, or its last word, is no credential, such as the
// retry count an SDK sends on every request; replacing a "0" everywhere would turn limit=10 into limit=1[scrubbed].
const shortestCredential = 8

// credentialParams are the words that mark a URL's query parameter as a credential, such as api_key, access_token,
// X-Amz-Signature or pwd. The recorder refuses a URL with one, or with user information: a cassette keeps its URL
// whole.
var credentialParams = []string{"key", "token", "secret", "sig", "auth", "pass", "pwd", "credential"}

// keptHeaders are the only response headers a cassette keeps: what a client acts on, such as OpenAI's Retry-After-Ms,
// which server/llm reads before Retry-After. The rest (cookies, request and organization ids, rate limits) never
// reach it.
var keptHeaders = []string{"Content-Type", "Retry-After", "Retry-After-Ms"}

// scrubbed replaces a credential.
const scrubbed = "[scrubbed]"

// recorder sends each request to next, and keeps what was sent and answered.
type recorder struct {
	keeping
	t         testing.TB
	next      http.RoundTripper
	mu        sync.Mutex
	exchanges []Exchange
	secrets   []string
}

// recordTo returns a client that sends through next, and writes the exchanges, scrubbed, to file when the test ends.
func recordTo(t testing.TB, file string, next http.RoundTripper) *http.Client {
	r := &recorder{t: t, next: next}
	t.Cleanup(func() {
		if err := r.writeCassette(file); err != nil {
			t.Error(err)
		}
	})
	return &http.Client{Transport: r}
}

func (r *recorder) RoundTrip(req *http.Request) (*http.Response, error) {
	body, err := readBody(req.Body)
	r.keep(req, body)
	if err != nil {
		return nil, err
	}
	if where, ok := findURLCredential(req.URL); ok {
		err := fmt.Errorf("stub: refused to record %s %s%s: %s may hold a credential, which the cassette would "+
			"keep; send it in a header", req.Method, req.URL.Host, req.URL.Path, where)
		r.t.Error(err)
		return nil, err
	}
	out := req.Clone(req.Context())
	out.Body, out.ContentLength = io.NopCloser(bytes.NewReader(body)), int64(len(body))
	resp, err := r.next.RoundTrip(out)
	if err != nil {
		return nil, err
	}
	answer, err := readBody(resp.Body)
	if err != nil {
		return nil, err
	}
	resp.Body = io.NopCloser(bytes.NewReader(answer))
	header := http.Header{}
	for _, name := range keptHeaders {
		if v := resp.Header.Values(name); len(v) > 0 {
			header[name] = slices.Clone(v)
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for name, values := range req.Header {
		if slices.Contains(publicHeaders, http.CanonicalHeaderKey(name)) {
			continue
		}
		for _, v := range values {
			candidates := []string{v}
			if fields := strings.Fields(v); len(fields) > 1 {
				candidates = append(candidates, fields[len(fields)-1])
			}
			for _, secret := range candidates {
				if len(secret) >= shortestCredential {
					r.secrets = append(r.secrets, secret)
				}
			}
		}
	}
	r.exchanges = append(r.exchanges, Exchange{
		Request:  Request{Method: req.Method, URL: req.URL.String(), Body: body},
		Response: Response{Status: resp.StatusCode, Header: header, Body: answer},
	})
	return resp, nil
}

// findURLCredential says where u may hold a credential: in its user information, in a query parameter whose name holds
// one of credentialParams, in any case, or in a pair with no name or no =, which a server may read by its place, once
// its value is as long as a credential can be (shortestCredential), whatever it spells. The query is split on both &
// and ;, as servers may split it, where url.Values drops a pair holding a ;.
func findURLCredential(u *url.URL) (string, bool) {
	if u.User != nil {
		return "its user information", true
	}
	for _, pair := range strings.FieldsFunc(u.RawQuery, func(r rune) bool { return r == '&' || r == ';' }) {
		name, value, named := strings.Cut(pair, "=")
		switch {
		case !named && len(unescape(name)) >= shortestCredential:
			return "a query pair with no =", true
		case named && name == "" && len(unescape(value)) >= shortestCredential:
			return "a query pair with no name", true
		}
		for _, word := range credentialParams {
			if strings.Contains(strings.ToLower(unescape(name)), word) {
				return "its query parameter " + unescape(name), true
			}
		}
	}
	return "", false
}

// unescape is a query's name or value unescaped, or as it is when it does not unescape.
func unescape(part string) string {
	if unescaped, err := url.QueryUnescape(part); err == nil {
		return unescaped
	}
	return part
}

// writeCassette writes the exchanges to file with every credential replaced, longest first, so none survives in part.
func (r *recorder) writeCassette(file string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	secrets := slices.Clone(r.secrets)
	slices.SortFunc(secrets, func(a, b string) int { return len(b) - len(a) })
	scrub := func(s string) string {
		for _, secret := range secrets {
			s = strings.ReplaceAll(s, secret, scrubbed)
		}
		return s
	}
	exchanges := make([]Exchange, len(r.exchanges))
	for i, e := range r.exchanges {
		header := http.Header{}
		for name, values := range e.Response.Header {
			for _, v := range values {
				header.Add(name, scrub(v))
			}
		}
		exchanges[i] = Exchange{
			Request:  Request{Method: e.Request.Method, URL: scrub(e.Request.URL), Body: Body(scrub(string(e.Request.Body)))},
			Response: Response{Status: e.Response.Status, Header: header, Body: Body(scrub(string(e.Response.Body)))},
		}
	}
	data, err := json.MarshalIndent(exchanges, "", "  ")
	if err != nil {
		return fmt.Errorf("stub: %s: %w", file, err)
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	return os.WriteFile(file, append(data, '\n'), 0o644)
}
