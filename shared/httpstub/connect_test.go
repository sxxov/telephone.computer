package httpstub

import (
	"errors"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/emptypb"
)

// A Connect client reads ConnectError's answer as the error the server refused with: its code, its message and its
// metadata.
func TestAConnectClientReadsAConnectErrorAsTheServersRefusal(t *testing.T) {
	t.Parallel()
	refused := connect.NewError(connect.CodeResourceExhausted, errors.New("over quota"))
	refused.Meta().Set("Retry-After", "120")
	res, err := ConnectError(refused)
	if err != nil {
		t.Fatal(err)
	}
	procedure := api + "/test.v1.TestService/Call"
	stub := New(t, Exchange{Request: Request{Method: http.MethodPost, URL: procedure}, Response: res})
	client := connect.NewClient[emptypb.Empty, emptypb.Empty](stub, procedure)
	_, err = client.CallUnary(t.Context(), connect.NewRequest(&emptypb.Empty{}))
	var got *connect.Error
	if !errors.As(err, &got) || got.Code() != connect.CodeResourceExhausted || got.Message() != "over quota" ||
		got.Meta().Get("Retry-After") != "120" {
		t.Errorf("the call failed with %v; want %v with its Retry-After", err, refused)
	}
}
