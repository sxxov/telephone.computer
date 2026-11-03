// Package fixture serves the plugin's fixture API, so the go-server output is tested end to end over Connect.
package fixture

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	v1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1connect"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1server"
)

// echo answers with fmt's rendering of the request it received and the content lengths it measured.
type echo struct{}

func (echo) Echo(_ context.Context, req fixturev1server.EchoRequest) (*v1.EchoResponse, error) {
	lengths := []uint32{uint32(req.Text.Len()), uint32(req.Media.Len()), uint32(req.Part.Caption.Len())}
	for _, p := range req.Parts {
		lengths = append(lengths, uint32(p.Caption.Len()))
	}
	for _, l := range req.Lines {
		lengths = append(lengths, uint32(l.Len()))
	}
	return &v1.EchoResponse{Printed: fmt.Sprintf("%+v", req), Lengths: lengths}, nil
}

func call(t *testing.T, req *v1.EchoRequest) *v1.EchoResponse {
	t.Helper()
	mux := http.NewServeMux()
	mux.Handle(fixturev1server.NewEchoServiceHandler(echo{}))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	res, err := fixturev1connect.NewEchoServiceClient(srv.Client(), srv.URL).Echo(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func TestHandlersReceiveContentOnlyAsSensitiveTypes(t *testing.T) {
	t.Parallel()
	res := call(t, &v1.EchoRequest{
		Text: "secret text", Media: []byte("secret media"), ChatKey: "chat-1", Digest: []byte{1, 2}, Limit: 7,
		Kind: v1.Kind_KIND_A, Part: &v1.EchoRequest_Part{Caption: "secret caption"},
		Parts: []*v1.EchoRequest_Part{{Caption: "secret p"}}, Lines: []string{"secret line"},
		At: timestamppb.New(time.Unix(1234, 5)),
	})
	if want := []uint32{11, 12, 14, 8, 11}; !slices.Equal(res.GetLengths(), want) {
		t.Errorf("content lengths = %v, want %v", res.GetLengths(), want)
	}
	if strings.Contains(res.GetPrinted(), "secret") {
		t.Errorf("the request struct prints content: %s", res.GetPrinted())
	}
	for _, shown := range []string{"ChatKey:chat-1", "Digest:[1 2]", "Limit:7", "Kind:KIND_A", "1970-01-01 00:20:34.000000005"} {
		if !strings.Contains(res.GetPrinted(), shown) {
			t.Errorf("the request struct lacks %s: %s", shown, res.GetPrinted())
		}
	}
}

func TestAnEmptyRequestConvertsToZeroValues(t *testing.T) {
	t.Parallel()
	if res := call(t, &v1.EchoRequest{}); !slices.Equal(res.GetLengths(), []uint32{0, 0, 0}) {
		t.Errorf("content lengths = %v, want three zeros", res.GetLengths())
	}
}
