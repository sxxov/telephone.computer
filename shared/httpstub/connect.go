package httpstub

import (
	"net/http"
	"net/http/httptest"

	"connectrpc.com/connect"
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
