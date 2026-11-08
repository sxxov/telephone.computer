// Package httpstub is the tests' HTTP, and so their LLM: a strict stub that answers only the exchanges a test expects,
// and cassettes, the exchanges an upstream API such as OpenAI's answered once, recorded and scrubbed. The code under
// test takes the *http.Client either returns as its client.
package httpstub

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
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
	"unicode/utf8"

	"telephone.computer/shared/direct"
)

// Exchange is one request a stub expects, and the response it answers with. A cassette is a JSON array of them.
type Exchange struct {
	Request  Request  `json:"request"`
	Response Response `json:"response"`
	// check, in an exchange Checked makes, judges the request's header and body in place of matching its body.
	check func(header http.Header, body []byte) error
}

// Request is what a request must be to match: its method, its URL and its body. Headers never match, so a cassette
// needs none of the credentials they carry.
type Request struct {
	Method string `json:"method"`
	URL    string `json:"url"`
	Body   Body   `json:"body,omitempty"`
}

// Post is the exchange of a POST of body to url, answered by response.
func Post(url, body string, response Response) Exchange {
	return Exchange{Request: Request{Method: http.MethodPost, URL: url, Body: Body(body)}, Response: response}
}

// Checked is the exchange of a request to url by method, whatever its body, that check passes, answered by response.
// check sees the request's header and body and may see requests another exchange takes, so it changes nothing; its
// error is its reason, which fails the test when no exchange takes the request. It is for a body that differs on every
// send, such as one holding a random id or the time it was sent: any other is matched whole, as Post's is.
func Checked(method, url string, check func(header http.Header, body []byte) error, response Response) Exchange {
	return Exchange{Request: Request{Method: method, URL: url}, Response: response, check: check}
}

// Lines reads file, a test's expected request bodies one a line, as the code it ports printed them, and fails unless
// the file holds want lines.
func Lines(file string, want int) ([]string, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimSuffix(string(data), "\n"), "\n")
	if len(lines) != want {
		return nil, fmt.Errorf("httpstub: %s has %d lines, want %d", file, len(lines), want)
	}
	return lines, nil
}

// Response is the answer.
type Response struct {
	Status int         `json:"status"`
	Header http.Header `json:"header,omitempty"`
	Body   Body        `json:"body,omitempty"`
}

// Body is an HTTP body. In a cassette, a JSON body is written as JSON, so its diff reads as the payload, and any other
// as a string. Two JSON bodies are equal when their tokens are, whatever their spacing.
type Body []byte

// MarshalJSON writes a JSON body as itself and any other text as a string. It refuses bytes that are not UTF-8.
func (b Body) MarshalJSON() ([]byte, error) {
	if json.Valid(b) && !bytes.HasPrefix(bytes.TrimSpace(b), []byte(`"`)) {
		return b, nil
	}
	if !utf8.Valid(b) {
		return nil, errors.New("httpstub: a body that is not UTF-8 text")
	}
	return json.Marshal(string(b))
}

// UnmarshalJSON reads a string as the text it holds, and any other JSON value as a compact JSON body.
func (b *Body) UnmarshalJSON(data []byte) error {
	if bytes.HasPrefix(data, []byte(`"`)) {
		var s string
		err := json.Unmarshal(data, &s)
		*b = Body(s)
		return err
	}
	var buf bytes.Buffer
	err := json.Compact(&buf, data)
	*b = buf.Bytes()
	return err
}

func (b Body) equal(other []byte) bool {
	return bytes.Equal(compact(b), compact(other))
}

func compact(b []byte) []byte {
	var buf bytes.Buffer
	if json.Compact(&buf, b) != nil {
		return b
	}
	return buf.Bytes()
}

// New returns a client whose transport answers exchanges, each once. A request takes the first unanswered exchange
// with its method, URL and body, or with its method and URL and whose check passes it when Checked made it, so
// identical requests are answered in order and others in any order. A request that no exchange takes fails the test,
// with each body the exchanges for its method and URL expect and each of their checks' reasons, and gets an error; so
// does, when the test ends, an exchange never asked for.
func New(t testing.TB, exchanges ...Exchange) *http.Client {
	t.Helper()
	s := &stub{t: t, pending: slices.Clone(exchanges)}
	t.Cleanup(s.unanswered)
	return &http.Client{Transport: s}
}

type stub struct {
	t       testing.TB
	mu      sync.Mutex
	pending []Exchange
}

func (s *stub) RoundTrip(req *http.Request) (*http.Response, error) {
	body, err := read(req.Body)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	url := req.URL.String()
	var expects, reasons []string // the bodies the exchanges for the method and URL expect, and their checks' reasons
	for i, e := range s.pending {
		if e.Request.Method != req.Method || e.Request.URL != url {
			continue
		}
		if e.check == nil && !e.Request.Body.equal(body) {
			expects = append(expects, string(e.Request.Body))
			continue
		}
		if e.check != nil {
			if err := e.check(req.Header, body); err != nil {
				reasons = append(reasons, err.Error())
				continue
			}
		}
		s.pending = slices.Delete(s.pending, i, i+1)
		return e.Response.http(req), nil
	}
	var why []string
	if len(expects) > 0 {
		why = append(why, fmt.Sprintf("sent the body\n%s\nbut the stub expects\n%s", body, strings.Join(expects, "\nor\n")))
	}
	if len(reasons) > 0 {
		why = append(why, "passes no check: "+strings.Join(reasons, "; "))
	}
	if len(why) == 0 {
		s.t.Errorf("httpstub: unexpected %s %s", req.Method, url)
		return nil, fmt.Errorf("httpstub: unexpected %s %s", req.Method, url)
	}
	s.t.Errorf("httpstub: %s %s %s", req.Method, url, strings.Join(why, "\nand "))
	return nil, fmt.Errorf("httpstub: no exchange takes %s %s", req.Method, url)
}

func (s *stub) unanswered() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.pending {
		s.t.Errorf("httpstub: expected %s %s, which the test never sent", e.Request.Method, e.Request.URL)
	}
}

func (r Response) http(req *http.Request) *http.Response {
	header := r.Header.Clone()
	if header == nil {
		header = http.Header{}
	}
	return &http.Response{
		Status: fmt.Sprintf("%d %s", r.Status, http.StatusText(r.Status)), StatusCode: r.Status,
		Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1, Header: header,
		Body: io.NopCloser(bytes.NewReader(r.Body)), ContentLength: int64(len(r.Body)), Request: req,
	}
}

// read reads and closes a body, as a transport must a request's.
func read(body io.ReadCloser) ([]byte, error) {
	if body == nil {
		return nil, nil
	}
	b, err := io.ReadAll(body)
	return b, errors.Join(err, body.Close())
}

var record = flag.Bool("record", false, "httpstub: send each cassette's requests to the network, and rewrite the cassette")

// Cassette returns a client that answers from the cassette file as New answers its exchanges. Under -record it
// sends each request to the network instead and, when the test ends, writes what was sent and answered to file,
// scrubbed of every request header's value but publicHeaders' and of every response header but keptHeaders. It
// refuses to record a URL whose query may hold a credential. It records over direct's transport, never through a
// proxy the environment names, as the product's clients connect.
func Cassette(t testing.TB, file string) *http.Client {
	t.Helper()
	if *record {
		live := direct.Transport(direct.DefaultDial)
		t.Cleanup(live.CloseIdleConnections)
		return recordTo(t, file, live)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("httpstub: %v: record it with go test -run %s -record", err, t.Name())
	}
	var exchanges []Exchange
	if err := json.Unmarshal(data, &exchanges); err != nil {
		t.Fatalf("httpstub: %s: %v", file, err)
	}
	return New(t, exchanges...)
}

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
		if err := r.write(file); err != nil {
			t.Error(err)
		}
	})
	return &http.Client{Transport: r}
}

func (r *recorder) RoundTrip(req *http.Request) (*http.Response, error) {
	body, err := read(req.Body)
	if err != nil {
		return nil, err
	}
	if where, ok := urlCredential(req.URL); ok {
		err := fmt.Errorf("httpstub: refused to record %s %s%s: %s may hold a credential, which the cassette would "+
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
	answer, err := read(resp.Body)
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

// urlCredential says where u may hold a credential: in its user information, in a query parameter whose name holds
// one of credentialParams, in any case, or in a pair with no name or no =, which a server may read by its place, once
// its value is as long as a credential can be (shortestCredential), whatever it spells. The query is split on both &
// and ;, as servers may split it, where url.Values drops a pair holding a ;.
func urlCredential(u *url.URL) (string, bool) {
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

// write writes the exchanges to file with every credential replaced, longest first, so none survives in part.
func (r *recorder) write(file string) error {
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
		return fmt.Errorf("httpstub: %s: %w", file, err)
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	return os.WriteFile(file, append(data, '\n'), 0o644)
}
