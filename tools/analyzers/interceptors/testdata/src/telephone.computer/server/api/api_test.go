package api

import (
	"context"
	"testing"

	"connectrpc.com/connect"
)

// A test may read what an interceptor passed on.
func TestLoggingPassesTheRequestOn(t *testing.T) {
	var got connect.AnyRequest
	next := func(_ context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		got = req
		return nil, nil
	}
	sent := &connect.Request[Note]{Msg: &Note{Text: "hi"}}
	_, _ = Logging(nil)(next)(context.Background(), sent)
	if got.Any().(*Note).Text != "hi" {
		t.Fatalf("got %v", got)
	}
}
