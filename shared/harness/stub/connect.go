package stub

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/emptypb"
)

// ConnectError is how a Connect server answers a unary call it refuses with err, as connect's own ErrorWriter writes
// it: the HTTP status of err's code, err's metadata among the headers, and the JSON body of its code and message. A
// test gives the code under test a refusal the server could send, never a hand-written one.
func ConnectError(err *connect.Error) (Response, error) {
	recorded := httptest.NewRecorder()
	call := httptest.NewRequest(http.MethodPost, "/", nil)
	call.Header.Set("Content-Type", "application/proto")
	if err := connect.NewErrorWriter().Write(recorded, call, err); err != nil {
		return Response{}, err
	}
	return Response{Status: recorded.Code, Header: recorded.Header().Clone(), Body: recorded.Body.Bytes()}, nil
}

// errKept ends GetURL's call once its URL is kept, before the call goes anywhere.
var errKept = errors.New("stub: the call's URL is kept, and it goes no further")

// FormatConnectGetURL is the URL of a Connect client's call of procedure (a generated route, such as
// apiv1connect.StateServiceGetStateProcedure) on the server at baseURL with req, sent with HTTP GET
// (connect.WithHTTPGet), as connect itself builds it: the procedure's path, and the query that carries req. A test
// expects the URL the code under test calls, never a hand-written one.
func FormatConnectGetURL[Req any](baseURL, procedure string, req *Req) (string, error) {
	var url string
	keep := &http.Client{Transport: roundTripper(func(sent *http.Request) (*http.Response, error) {
		url = sent.URL.String()
		return nil, errKept
	})}
	client := connect.NewClient[Req, emptypb.Empty](keep, baseURL+procedure, connect.WithHTTPGet(),
		connect.WithIdempotency(connect.IdempotencyNoSideEffects))
	if _, err := client.CallUnary(context.Background(), connect.NewRequest(req)); !errors.Is(err, errKept) {
		return "", fmt.Errorf("stub: the URL of a GET of %s: %w", procedure, err)
	}
	return url, nil
}

// roundTripper is a function as an http.RoundTripper.
type roundTripper func(*http.Request) (*http.Response, error)

func (f roundTripper) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
