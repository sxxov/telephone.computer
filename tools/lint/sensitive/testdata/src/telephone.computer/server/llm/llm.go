package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"

	"telephone.computer/shared/sensitive"
)

// Body may read raw content: llm is one of the two readers. What the encoder writes holds it, and leaves only through
// the sender.
func Body(text sensitive.Text, media sensitive.Media) ([]byte, error) {
	return encode([]any{sensitive.RevealText(text), sensitive.RevealMedia(media)}) // want `a revealed value goes where it may leave the content path`
}

// authorize is a request encoder (scope.Encoders): llm uses a credential, so it may reveal its key, and the key may go
// into the request's header as it is.
func authorize(req *http.Request, key sensitive.Secret) {
	req.Header.Set("Authorization", "Bearer "+sensitive.RevealSecret(key))
}

// Authorized sends the key only through authorize.
func Authorized(req *http.Request, key sensitive.Secret) { authorize(req, key) }

// KeyLogged reveals the key outside the encoder, where the content path's rule follows it as it follows content.
func KeyLogged(key sensitive.Secret) {
	log.Print(sensitive.RevealSecret(key)) // want `a revealed value goes where it may leave the content path`
}

// Gateway is the gateway's shape: post is the one sender (scope.Sender), and attempt reads what OpenAI answered.
type Gateway struct {
	client *http.Client
	key    sensitive.Secret
	last   string
	copy   string
}

type exchange struct {
	path string
	body []byte
}

type usage struct {
	known bool
	cost  int64
}

const errorBodyMax = 4 << 10

func New(client *http.Client, key sensitive.Secret) *Gateway {
	return &Gateway{client: client, key: key}
}

// KeepKey keeps the key as plain text in the gateway, which prints with it.
func (g *Gateway) KeepKey() {
	g.copy = sensitive.RevealSecret(g.key) // want `a revealed value goes where it may leave`
}

// post is the sender: what the encoder wrote goes into the request as it is. Its body is read as a consumer's, so the
// body may not go into the package's error.
func (g *Gateway) post(ctx context.Context, x exchange) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.openai.com/v1/"+x.path,
		bytes.NewReader(x.body))
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	authorize(req, g.key)
	if len(x.body) > 1<<30 {
		return nil, &Failure{Code: string(x.body)} // want `a revealed value goes where it may leave`
	}
	resp, err := g.client.Do(req)
	return resp, sensitive.WrapErr(err)
}

// attempt reads the answer, which may echo what the request held.
func (g *Gateway) attempt(ctx context.Context, x exchange) ([]byte, error) {
	resp, err := g.post(ctx, x)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		_ = resp.Body.Close()
		return nil, &Failure{Code: "http_" + strconv.Itoa(resp.StatusCode)}
	}
	return readAll(resp.Body, 1<<20)
}

func readAll(body io.ReadCloser, limit int64) ([]byte, error) {
	out, err := io.ReadAll(io.LimitReader(body, limit+1))
	return out, sensitive.WrapErr(errors.Join(err, body.Close()))
}

func (g *Gateway) send(ctx context.Context, x exchange) ([]byte, usage, error) {
	answer, err := g.attempt(ctx, x)
	return answer, usage{known: err == nil}, err
}

type transcriptAnswer struct {
	Text *string `json:"text"`
}

// readTranscript decodes an answer: its text holds what the answer held, and its numbers are facts.
func readTranscript(body []byte, seconds float64, cost int64) (string, usage, error) {
	var answer transcriptAnswer
	if json.Unmarshal(body, &answer) != nil || answer.Text == nil {
		return "", usage{cost: cost}, &Failure{Code: "envelope"}
	}
	return strings.TrimSpace(*answer.Text), usage{known: true, cost: int64(seconds)}, nil
}

type Audio struct {
	Bytes   sensitive.Media
	Seconds float64
}

// Transcribe hands its caller the words as a new sensitive value.
func (g *Gateway) Transcribe(ctx context.Context, a Audio) (sensitive.Text, error) {
	body, err := encode(map[string]string{"file": string(sensitive.RevealMedia(a.Bytes))})
	if err != nil {
		return sensitive.Text{}, err
	}
	answer, _, err := g.send(ctx, exchange{path: "audio/transcriptions", body: body})
	if err != nil {
		return sensitive.Text{}, err
	}
	text, _, err := readTranscript(answer, a.Seconds, 0)
	return sensitive.NewText(text), err
}

type ExtractOutput struct{ Memories []Extracted }

type Extracted struct{ Content string }

// Extract is one of scope.Answers: it hands its caller what the answer held.
func (g *Gateway) Extract(ctx context.Context, t sensitive.Text) (ExtractOutput, error) {
	body, err := encode([]string{sensitive.RevealText(t)})
	if err != nil {
		return ExtractOutput{}, err
	}
	answer, _, err := g.send(ctx, exchange{path: "responses", body: body})
	if err != nil {
		return ExtractOutput{}, err
	}
	var out ExtractOutput
	if err := json.Unmarshal(answer, &out); err != nil {
		return ExtractOutput{}, sensitive.WrapErr(err)
	}
	return out, nil
}

// Answer is not one of scope.Answers: what the answer held may not leave through it.
func (g *Gateway) Answer(ctx context.Context) (string, error) {
	answer, _, err := g.send(ctx, exchange{path: "responses"})
	return string(answer), err // want `a revealed value goes where it may leave`
}
