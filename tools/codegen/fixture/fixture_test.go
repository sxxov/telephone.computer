// Package fixture serves the plugin's fixture API, so the go-server output is tested end to end over Connect.
package fixture

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/shared/logtest"
	v1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1connect"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1server"
)

// echo answers with fmt's rendering of the request it received and the content and secret lengths it measured.
type echo struct{}

func (echo) Echo(_ context.Context, req fixturev1server.EchoRequest) (*v1.EchoResponse, error) {
	lengths := []uint32{uint32(req.Text.Len()), uint32(req.Media.Len()), uint32(req.Part.Caption.Len())}
	for _, p := range req.Parts {
		lengths = append(lengths, uint32(p.Caption.Len()))
	}
	for _, l := range req.Lines {
		lengths = append(lengths, uint32(l.Len()))
	}
	lengths = append(lengths, uint32(req.Token.Len()))
	return &v1.EchoResponse{Printed: fmt.Sprintf("%+v", req), Lengths: lengths}, nil
}

func (echo) Bounded(_ context.Context, req fixturev1server.BoundedRequest) (*v1.BoundedResponse, error) {
	return &v1.BoundedResponse{Printed: fmt.Sprintf("%+v", req)}, nil
}

func call(t *testing.T, req *v1.EchoRequest) *v1.EchoResponse {
	t.Helper()
	srv := serve(t, generated)
	res, err := fixturev1connect.NewEchoServiceClient(srv.Client(), srv.URL).Echo(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func TestHandlersReceiveContentAndSecretsOnlyAsSensitiveTypes(t *testing.T) {
	t.Parallel()
	text, media, caption, part, line, token := "text "+logtest.Sentinel, "media "+logtest.Sentinel,
		"a caption "+logtest.Sentinel, "p "+logtest.Sentinel, "a line "+logtest.Sentinel, "token."+logtest.Sentinel
	res := call(t, &v1.EchoRequest{
		Text: text, Media: []byte(media), ChatKey: "chat-1", Digest: []byte{1, 2}, Limit: 7,
		Kind: v1.Kind_KIND_A, Part: &v1.EchoRequest_Part{Caption: caption},
		Parts: []*v1.EchoRequest_Part{{Caption: part}}, Lines: []string{line},
		At: timestamppb.New(time.Unix(1234, 5)), Token: token,
	})
	want := []uint32{
		uint32(len(text)), uint32(len(media)), uint32(len(caption)), uint32(len(part)), uint32(len(line)),
		uint32(len(token)),
	}
	if !slices.Equal(res.GetLengths(), want) {
		t.Errorf("content and secret lengths = %v, want %v", res.GetLengths(), want)
	}
	if form, holds := logtest.Holds(res.GetPrinted()); holds {
		t.Errorf("the request struct prints content or a secret, %s: %s", form, res.GetPrinted())
	}
	for _, shown := range []string{"ChatKey:chat-1", "Digest:[1 2]", "Limit:7", "Kind:KIND_A", "1970-01-01 00:20:34.000000005"} {
		if !strings.Contains(res.GetPrinted(), shown) {
			t.Errorf("the request struct lacks %s: %s", shown, res.GetPrinted())
		}
	}
}

func TestAnEmptyRequestConvertsToZeroValues(t *testing.T) {
	t.Parallel()
	if res := call(t, &v1.EchoRequest{}); !slices.Equal(res.GetLengths(), []uint32{0, 0, 0, 0}) {
		t.Errorf("content and secret lengths = %v, want four zeros", res.GetLengths())
	}
}
