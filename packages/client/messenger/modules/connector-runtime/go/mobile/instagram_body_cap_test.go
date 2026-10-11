package mobile

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-meta/pkg/instameow"
	"go.mau.fi/mautrix-meta/pkg/messagix/httpclient"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
)

var errInstagramHistoryBodyTooLarge = errors.New("synthetic Instagram history body exceeds limit")

type localResponseTransport func(*http.Request) (*http.Response, error)

func (transport localResponseTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return transport(request)
}

type countedResponseBody struct {
	reader strings.Reader
	read   int
	closed bool
}

func (body *countedResponseBody) Read(output []byte) (int, error) {
	count, err := body.reader.Read(output)
	body.read += count
	return count, err
}

func (body *countedResponseBody) Close() error {
	body.closed = true
	return nil
}

type cappedResponseBody struct {
	io.ReadCloser
	remaining int64
}

func (body *cappedResponseBody) Read(output []byte) (int, error) {
	if body.remaining == 0 {
		var probe [1]byte
		count, err := body.ReadCloser.Read(probe[:])
		if count != 0 {
			return 0, errInstagramHistoryBodyTooLarge
		}
		return 0, err
	}
	if int64(len(output)) > body.remaining {
		output = output[:body.remaining]
	}
	count, err := body.ReadCloser.Read(output)
	body.remaining -= int64(count)
	return count, err
}

func TestInstagramIsolatedClientCanCapPinnedResponseRead(t *testing.T) {
	const bodyLimit = 32
	live := instameow.NewClient(instameow.ClientParams{Log: zerolog.Nop()})
	liveTransport := live.GetHTTP().HTTP.Transport
	history := instameow.NewClient(instameow.ClientParams{Log: zerolog.Nop()})

	for _, test := range []struct {
		name    string
		body    string
		tooLong bool
	}{
		{name: "exact limit", body: strings.Repeat("a", bodyLimit)},
		{name: "over limit", body: strings.Repeat("b", bodyLimit+2048), tooLong: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			observed := &countedResponseBody{reader: *strings.NewReader(test.body)}
			history.GetHTTP().HTTP.Transport = localResponseTransport(func(request *http.Request) (*http.Response, error) {
				if request.URL.Host != "ig.invalid" || request.URL.Path != "/graphql" {
					t.Fatalf("unexpected request target: %s", request.URL)
				}
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     make(http.Header),
					Body:       &cappedResponseBody{ReadCloser: observed, remaining: bodyLimit},
					Request:    request,
				}, nil
			})
			_, received, err := history.GetHTTP().MakeRequestOnce(
				context.Background(), "https://ig.invalid/graphql", http.MethodPost, http.Header{}, nil, types.FORM,
			)
			if test.tooLong {
				if !errors.Is(err, httpclient.ErrResponseReadFailed) || !errors.Is(err, errInstagramHistoryBodyTooLarge) || received != nil {
					t.Fatalf("over-limit result = %d bytes, %v", len(received), err)
				}
				if observed.read != bodyLimit+1 {
					t.Fatalf("over-limit source read = %d, want %d", observed.read, bodyLimit+1)
				}
			} else if err != nil || string(received) != test.body || observed.read != bodyLimit {
				t.Fatalf("exact-limit result = %q, %d source bytes, %v", received, observed.read, err)
			}
			if !observed.closed {
				t.Fatal("source response body was not closed")
			}
			if live.GetHTTP().HTTP.Transport != liveTransport {
				t.Fatal("isolated history response changed the live client's transport")
			}
		})
	}

	installed := history.GetHTTP().HTTP.Transport
	history.GetHTTP().SetConfig(history.GetHTTP().HTTPSettings)
	if history.GetHTTP().HTTP.Transport == installed {
		t.Fatal("SetConfig unexpectedly preserved the response cap")
	}
}

func TestInstagramIsolatedResponseCapFollowsRedirect(t *testing.T) {
	const bodyLimit = 16
	history := instameow.NewClient(instameow.ClientParams{Log: zerolog.Nop()})
	observed := &countedResponseBody{reader: *strings.NewReader(strings.Repeat("x", bodyLimit+1024))}
	requests := 0
	history.GetHTTP().HTTP.Transport = localResponseTransport(func(request *http.Request) (*http.Response, error) {
		requests++
		if request.URL.Path == "/graphql" {
			return &http.Response{
				StatusCode: http.StatusFound,
				Header:     http.Header{"Location": {"/history-page"}},
				Body:       io.NopCloser(strings.NewReader("")),
				Request:    request,
			}, nil
		}
		if request.URL.Path != "/history-page" {
			t.Fatalf("unexpected redirect target: %s", request.URL)
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       &cappedResponseBody{ReadCloser: observed, remaining: bodyLimit},
			Request:    request,
		}, nil
	})
	_, received, err := history.GetHTTP().MakeRequestOnce(
		context.Background(), "https://ig.invalid/graphql", http.MethodPost, http.Header{}, nil, types.FORM,
	)
	if requests != 2 || !errors.Is(err, errInstagramHistoryBodyTooLarge) || received != nil || observed.read != bodyLimit+1 || !observed.closed {
		t.Fatalf("redirect = %d requests, %d body bytes, %d source bytes, closed=%t, error=%v",
			requests, len(received), observed.read, observed.closed, err)
	}
}
