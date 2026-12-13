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

	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
	v1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1/fixturev1connect"
	"telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1/fixturev1server"
)

// echo answers with fmt's rendering of the request it received and the content and secret lengths it measured, and
// says the request's content back.
type echo struct{}

func (echo) Echo(_ context.Context, req fixturev1server.EchoRequest) (fixturev1server.EchoResponse, error) {
	lengths := []uint32{uint32(req.Text.CountBytes()), uint32(req.Media.CountBytes()), uint32(req.Part.Caption.CountBytes())}
	for _, p := range req.Parts {
		lengths = append(lengths, uint32(p.Caption.CountBytes()))
	}
	for _, l := range req.Lines {
		lengths = append(lengths, uint32(l.CountBytes()))
	}
	lengths = append(lengths, uint32(req.Token.CountBytes()))
	return fixturev1server.EchoResponse{Printed: sensitive.NewText(fmt.Sprintf("%+v", req)), Lengths: lengths,
		Said: req.Text, Parts: req.Parts, Lines: req.Lines, At: req.At}, nil
}

func (echo) Bounded(_ context.Context, req fixturev1server.BoundedRequest) (fixturev1server.BoundedResponse, error) {
	return fixturev1server.BoundedResponse{Printed: sensitive.NewText(fmt.Sprintf("%+v", req))}, nil
}

func call(t *testing.T, req *v1.EchoRequest) *v1.EchoResponse {
	t.Helper()
	srv := serve(t, mountGenerated)
	res, err := fixturev1connect.NewEchoServiceClient(srv.Client(), srv.URL).Echo(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func TestHandlersReceiveContentAndSecretsOnlyAsSensitiveTypes(t *testing.T) {
	t.Parallel()
	text, media, caption, part, line, token := "text "+sink.Sentinel, "media "+sink.Sentinel,
		"a caption "+sink.Sentinel, "p "+sink.Sentinel, "a line "+sink.Sentinel, "token."+sink.Sentinel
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
	if form, holds := sink.FindSentinel(res.GetPrinted()); holds {
		t.Errorf("the request struct prints content or a secret, %s: %s", form, res.GetPrinted())
	}
	for _, shown := range []string{"ChatKey:chat-1", "Digest:[1 2]", "Limit:7", "Kind:KIND_A", "1970-01-01 00:20:34.000000005"} {
		if !strings.Contains(res.GetPrinted(), shown) {
			t.Errorf("the request struct lacks %s: %s", shown, res.GetPrinted())
		}
	}
}

// A handler returns content as sensitive.Text, in a reply struct, and the generated handler converts it into the
// response once the handler has returned: the client reads back each field as the request held it.
func TestHandlersReturnContentOnlyAsSensitiveTypes(t *testing.T) {
	t.Parallel()
	text, caption, line := "text "+sink.Sentinel, "p "+sink.Sentinel, "a line "+sink.Sentinel
	at := time.Unix(1234, 5)
	res := call(t, &v1.EchoRequest{Text: text, Parts: []*v1.EchoRequest_Part{{Caption: caption}}, Lines: []string{line},
		At: timestamppb.New(at)})
	if res.GetSaid() != text || len(res.GetParts()) != 1 || res.GetParts()[0].GetCaption() != caption ||
		!slices.Equal(res.GetLines(), []string{line}) || !res.GetAt().AsTime().Equal(at) {
		t.Errorf("the response says back %d bytes of text, %d parts, %d lines, at %v; want the request's %d bytes, one "+
			"part, one line, at %v", len(res.GetSaid()), len(res.GetParts()), len(res.GetLines()), res.GetAt().AsTime(),
			len(text), at)
	}
}

func TestAnEmptyRequestConvertsToZeroValues(t *testing.T) {
	t.Parallel()
	if res := call(t, &v1.EchoRequest{}); !slices.Equal(res.GetLengths(), []uint32{0, 0, 0, 0}) {
		t.Errorf("content and secret lengths = %v, want four zeros", res.GetLengths())
	}
}
