// Package stub is the tests' HTTP, and so their LLM: a strict stub that answers only the exchanges a test expects,
// and cassettes, the exchanges an upstream API such as OpenAI's answered once, recorded and scrubbed. The code under
// test takes the *http.Client either returns as its client.
package stub

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"telephone.computer/shared/direct"
)

// Exchange is one request a stub expects, and the response it answers with. A cassette is a JSON array of them.
type Exchange struct {
	Request  Request  `json:"request"`
	Response Response `json:"response"`
	// check, in an exchange Expect makes, judges the request's header and body in place of matching its body.
	check func(header http.Header, body []byte) error
	// hung, in an exchange Hold makes, never answers.
	hung bool
	// release, in an exchange HoldUntil makes, is closed when it answers.
	release <-chan struct{}
	// taken, in an exchange NotifyTaken makes, is closed when a request takes it.
	taken chan<- struct{}
}

// Request is what a request must be to match: its method, its URL and its body. Headers never match, so a cassette
// needs none of the credentials they carry.
type Request struct {
	Method string `json:"method"`
	URL    string `json:"url"`
	Body   Body   `json:"body,omitempty"`
}

func AnswerJSON(t testing.TB, status int, v any) Response {
	t.Helper()
	body, err := json.Marshal(v)
	if err != nil {
		t.Errorf("stub: %v", err)
	}
	return Response{Status: status, Header: http.Header{"Content-Type": {"application/json"}}, Body: body}
}

// Post is the exchange of a POST of body to url, answered by response.
func Post(url, body string, response Response) Exchange {
	return Exchange{Request: Request{Method: http.MethodPost, URL: url, Body: Body(body)}, Response: response}
}

// Expect is the exchange of a request to url by method, whatever its body, that check passes, answered by response.
// check sees the request's header and body and may see requests another exchange takes, so it changes nothing; its
// error is its reason, which fails the test when no exchange takes the request. It is for a body that differs on every
// send, such as one holding a random id or the time it was sent: any other is matched whole, as Post's is.
func Expect(method, url string, check func(header http.Header, body []byte) error, response Response) Exchange {
	return Exchange{Request: Request{Method: method, URL: url}, Response: response, check: check}
}

// Hold is e from a server that never answers: the request it takes waits until its context ends, and fails with the
// context's error, as a request to a host that accepted the connection and went silent does.
func Hold(e Exchange) Exchange {
	e.hung = true
	return e
}

// HoldUntil is e from a server whose answer arrives late: the request it takes waits until release is closed, then is
// answered as e says, or fails with its context's error if that ends first.
func HoldUntil(e Exchange, release <-chan struct{}) Exchange {
	e.release = release
	return e
}

// NotifyTaken is e, which closes taken once a request takes it, before it answers: a test that holds e's answer
// (HoldUntil) acts while its code waits on it, sure the code has sent it.
func NotifyTaken(e Exchange, taken chan<- struct{}) Exchange {
	e.taken = taken
	return e
}

// ReadLines reads file, a test's expected request bodies one a line, as the code it ports printed them, and fails
// unless the file holds want lines.
func ReadLines(file string, want int) ([]string, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimSuffix(string(data), "\n"), "\n")
	if len(lines) != want {
		return nil, fmt.Errorf("stub: %s has %d lines, want %d", file, len(lines), want)
	}
	return lines, nil
}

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
		return nil, errors.New("stub: a body that is not UTF-8 text")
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

func (b Body) matches(other []byte) bool {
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
// with its method, URL and body, or with its method and URL and whose check passes it when Expect made it, so
// identical requests are answered in order and others in any order. A request that no exchange takes fails the test,
// with each body the exchanges for its method and URL expect and each of their checks' reasons, and gets an error; so
// does, when the test ends, an exchange never asked for. ListSent reads what each request was sent with.
func New(t testing.TB, exchanges ...Exchange) *http.Client {
	t.Helper()
	s := &stub{t: t, pending: slices.Clone(exchanges)}
	t.Cleanup(s.failUnanswered)
	return &http.Client{Transport: s}
}

// Sent is one request a client of New or ReplayCassette was sent: when, to which URL, its Authorization header, which
// no exchange matches, so a test reads the credential its code sends here, and its body, so a test reads what its code
// sent that differs on every send, such as a random challenge.
type Sent struct {
	At            time.Time
	URL           string
	Authorization string
	Body          string
}

// ListSent is each request c was sent so far, in order, whether or not an exchange took it. c is a client New or
// ReplayCassette returned: any other is a programming error, and ListSent panics.
func ListSent(c *http.Client) []Sent {
	k, ok := c.Transport.(interface{ listSent() []Sent })
	if !ok {
		panic("stub: ListSent takes a client New or ReplayCassette returned")
	}
	return k.listSent()
}

// keeping keeps what ListSent reads of each request a transport is sent.
type keeping struct {
	keptMu sync.Mutex
	sent   []Sent
}

func (k *keeping) keep(req *http.Request, body []byte) {
	k.keptMu.Lock()
	defer k.keptMu.Unlock()
	k.sent = append(k.sent, Sent{
		At: time.Now(), URL: req.URL.String(), Authorization: req.Header.Get("Authorization"), Body: string(body),
	})
}

func (k *keeping) listSent() []Sent {
	k.keptMu.Lock()
	defer k.keptMu.Unlock()
	return slices.Clone(k.sent)
}

type stub struct {
	keeping
	t       testing.TB
	mu      sync.Mutex
	pending []Exchange
}

func (s *stub) RoundTrip(req *http.Request) (*http.Response, error) {
	body, err := readBody(req.Body)
	s.keep(req, body)
	if err != nil {
		return nil, err
	}
	e, err := s.takeExchange(req, body)
	if err != nil {
		return nil, err
	}
	if e.taken != nil {
		close(e.taken)
	}
	if e.hung {
		<-req.Context().Done()
		return nil, context.Cause(req.Context())
	}
	if e.release != nil {
		select {
		case <-e.release:
		case <-req.Context().Done():
			return nil, context.Cause(req.Context())
		}
	}
	return e.Response.buildHTTPResponse(req), nil
}

// takeExchange removes the first pending exchange that takes req, sent with body, or fails the test and says why
// none does.
func (s *stub) takeExchange(req *http.Request, body []byte) (Exchange, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	url := req.URL.String()
	var expects, reasons []string // the bodies the exchanges for the method and URL expect, and their checks' reasons
	for i, e := range s.pending {
		if e.Request.Method != req.Method || e.Request.URL != url {
			continue
		}
		if e.check == nil && !e.Request.Body.matches(body) {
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
		return e, nil
	}
	var why []string
	if len(expects) > 0 {
		why = append(why, fmt.Sprintf("sent the body\n%s\nbut the stub expects\n%s", body, strings.Join(expects, "\nor\n")))
	}
	if len(reasons) > 0 {
		why = append(why, "passes no check: "+strings.Join(reasons, "; "))
	}
	if len(why) == 0 {
		s.t.Errorf("stub: unexpected %s %s", req.Method, url)
		return Exchange{}, fmt.Errorf("stub: unexpected %s %s", req.Method, url)
	}
	s.t.Errorf("stub: %s %s %s", req.Method, url, strings.Join(why, "\nand "))
	return Exchange{}, fmt.Errorf("stub: no exchange takes %s %s", req.Method, url)
}

// Restartable is a server a test restarts: it answers each request through the client of its last Restart, a strict
// stub of its own, which knows nothing of the requests an earlier one took. A request before the first Restart is a
// programming error, and panics.
type Restartable struct {
	mu   sync.Mutex
	stub http.RoundTripper
}

// Restart answers every later request through stub, a client New returned.
func (r *Restartable) Restart(stub *http.Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stub = stub.Transport
}

func (r *Restartable) RoundTrip(req *http.Request) (*http.Response, error) {
	r.mu.Lock()
	stub := r.stub
	r.mu.Unlock()
	return stub.RoundTrip(req)
}

func (s *stub) failUnanswered() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.pending {
		s.t.Errorf("stub: expected %s %s, which the test never sent", e.Request.Method, e.Request.URL)
	}
}

func (r Response) buildHTTPResponse(req *http.Request) *http.Response {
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

// readBody reads and closes a body, as a transport must a request's.
func readBody(body io.ReadCloser) ([]byte, error) {
	if body == nil {
		return nil, nil
	}
	b, err := io.ReadAll(body)
	return b, errors.Join(err, body.Close())
}

var record = flag.Bool("record", false, "stub: send each cassette's requests to the network, and rewrite the cassette")

// ReplayCassette returns a client that answers from the cassette file as New answers its exchanges. Under -record it
// sends each request to the network instead and, when the test ends, writes what was sent and answered to file,
// scrubbed of every request header's value but publicHeaders' and of every response header but keptHeaders. It
// refuses to record a URL whose query may hold a credential. It records over direct's transport, never through a
// proxy the environment names, as the product's clients connect.
func ReplayCassette(t testing.TB, file string) *http.Client {
	t.Helper()
	if *record {
		live := direct.NewTransport()
		t.Cleanup(live.CloseIdleConnections)
		return recordTo(t, file, live)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("stub: %v: record it with go test -run %s -record", err, t.Name())
	}
	var exchanges []Exchange
	if err := json.Unmarshal(data, &exchanges); err != nil {
		t.Fatalf("stub: %s: %v", file, err)
	}
	return New(t, exchanges...)
}
