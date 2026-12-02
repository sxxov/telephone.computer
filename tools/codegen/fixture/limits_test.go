package fixture

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/api"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/window"
	v1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1connect"
	"telephone.computer/tools/codegen/fixture/gen/fixture/v1/fixturev1server"
)

// makeWidest returns BoundedRequest at its largest as binary: four-byte runes up to each rune bound, every byte bound
// full, and negative varints, ten bytes each.
func makeWidest() *v1.BoundedRequest {
	const r = "\U0001F600" // four bytes
	return &v1.BoundedRequest{
		Name: strings.Repeat(r, 8), Code: strings.Repeat("c", 16), Both: r + r + "ab", Blob: make([]byte, 10),
		Tags: []string{strings.Repeat(r, 4), strings.Repeat(r, 4), strings.Repeat(r, 4)}, Counts: []int64{-1, -1},
		Kind: v1.Kind(-1), Flag: true, Small: math.MaxUint32, At: &timestamppb.Timestamp{Seconds: -1, Nanos: -1},
		Inner: &v1.BoundedRequest_Inner{Note: strings.Repeat(r, 3)}, Token: strings.Repeat(r, 4),
	}
}

// makeLongest returns BoundedRequest at its longest as JSON: control characters, six bytes each as \u00XX, up to each
// bound, and the longest numbers, enum name and timestamp protojson writes.
func makeLongest() *v1.BoundedRequest {
	const c = "\x01"
	return &v1.BoundedRequest{
		Name: strings.Repeat(c, 8), Code: strings.Repeat(c, 16), Both: strings.Repeat(c, 8), Blob: make([]byte, 10),
		Tags:   []string{strings.Repeat(c, 4), strings.Repeat(c, 4), strings.Repeat(c, 4)},
		Counts: []int64{math.MinInt64, math.MinInt64}, Kind: v1.Kind_KIND_TWO_WORDS, Flag: true, Small: math.MaxUint32,
		At:    timestamppb.New(time.Date(9999, 12, 31, 23, 59, 59, 999999999, time.UTC)),
		Inner: &v1.BoundedRequest_Inner{Note: strings.Repeat(c, 3)}, Token: strings.Repeat(c, 4),
	}
}

// makeSized returns a request whose binary encoding is n bytes, padded by a field a newer schema might add.
func makeSized(n int) (*v1.BoundedRequest, error) {
	for pad := n; pad >= 0; pad-- {
		req := &v1.BoundedRequest{}
		req.ProtoReflect().SetUnknown(protowire.AppendBytes(protowire.AppendTag(nil, 1000, protowire.BytesType),
			make([]byte, pad)))
		if proto.Size(req) == n {
			return req, nil
		}
	}
	return nil, fmt.Errorf("no padded request is %d bytes", n)
}

// callBounded calls Bounded on srv with req.
func callBounded(srv *served, req *v1.BoundedRequest, opts ...connect.ClientOption) error {
	_, err := fixturev1connect.NewEchoServiceClient(srv.Client(), srv.URL, opts...).Bounded(context.Background(), req)
	return err
}

// A call whose request the schema bounds reads no more than the schema allows. Its handler reads a request with every
// field at its largest, as binary and as JSON, and one exactly at the limit, and refuses one byte more with
// ResourceExhausted, before any interceptor, even served with a looser limit.
func TestACallReadsNoMoreThanItsSchemaAllows(t *testing.T) {
	t.Parallel()
	limit, ok := fixturev1server.ReadBytesMax(fixturev1connect.EchoServiceBoundedProcedure)
	if !ok {
		t.Fatal("Bounded has no read limit")
	}
	binary, err := proto.Marshal(makeWidest())
	if err != nil {
		t.Fatal(err)
	}
	json, err := protojson.Marshal(makeLongest())
	if err != nil {
		t.Fatal(err)
	}
	// The binary bound is reached exactly (tools/codegen's limits test adds it up), and JSON's within the bytes a
	// zero-valued enum name and false would add, and the spaces protojson may leave out.
	if len(binary) != 229 {
		t.Errorf("the largest request as binary is %d bytes, want 229", len(binary))
	}
	if len(json) > limit {
		t.Errorf("the largest request as JSON is %d bytes, over the limit of %d", len(json), limit)
	}
	at, err := makeSized(limit)
	if err != nil {
		t.Fatal(err)
	}
	over, err := makeSized(limit + 1)
	if err != nil {
		t.Fatal(err)
	}
	srv := serve(t, mountGenerated)
	for name, err := range map[string]error{
		"the largest request as binary":             callBounded(srv, makeWidest()),
		"the largest request as JSON":               callBounded(srv, makeLongest(), connect.WithProtoJSON()),
		fmt.Sprintf("a request of %d bytes", limit): callBounded(srv, at),
	} {
		if err != nil {
			t.Errorf("%s: %v, want it read", name, err)
		}
	}
	if n := srv.intercepted.Load(); n != 3 {
		t.Errorf("%d calls reached the interceptors, want 3", n)
	}
	for name, opts := range map[string][]connect.HandlerOption{
		"its own options": nil, "a looser limit": {connect.WithReadMaxBytes(2 * limit)},
	} {
		srv := serve(t, mountGenerated, opts...)
		if err := callBounded(srv, over); connect.CodeOf(err) != connect.CodeResourceExhausted {
			t.Errorf("served with %s, a request of %d bytes: %v, want ResourceExhausted", name, limit+1, err)
		}
		if n := srv.intercepted.Load(); n != 0 {
			t.Errorf("served with %s, %d calls reached the interceptors, want none", name, n)
		}
	}
}

// A call whose request holds a field no rule bounds has no read limit of its own: it reads what its options allow.
func TestACallWithAnUnboundedFieldHasNoLimit(t *testing.T) {
	t.Parallel()
	if n, ok := fixturev1server.ReadBytesMax(fixturev1connect.EchoServiceEchoProcedure); ok {
		t.Errorf("Echo, whose text no rule bounds, has a read limit of %d", n)
	}
}

// BoundedCalls yields each call whose schema bounds its request, with its read limit: Bounded, and not Echo.
func TestBoundedCallsAreTheCallsWithALimit(t *testing.T) {
	t.Parallel()
	limit, ok := fixturev1server.ReadBytesMax(fixturev1connect.EchoServiceBoundedProcedure)
	if !ok {
		t.Fatal("Bounded has no read limit")
	}
	want := map[string]int{fixturev1connect.EchoServiceBoundedProcedure: limit}
	if got := maps.Collect(fixturev1server.BoundedCalls()); !maps.Equal(got, want) {
		t.Errorf("BoundedCalls yields %v, want %v", got, want)
	}
}

// reached is the fixture's Echo, counting the calls that reach it.
type reached struct {
	echo
	calls *atomic.Int32
}

func (r reached) Echo(ctx context.Context, req fixturev1server.EchoRequest) (*v1.EchoResponse, error) {
	r.calls.Add(1)
	return r.echo.Echo(ctx, req)
}

// JSON carries a window's media base64-encoded, a third larger than the bytes. Through server/api's mux, a JSON body
// holding a full window's media, padded to the limit every service shares, reaches the handler of a call with no
// limit of its own: Echo, whose text and media no rule bounds, since every call of the server's API has one. One byte
// more is refused before the handler runs.
func TestAFullWindowFitsTheServersSharedLimitAsJSONAndOneByteMoreIsRefused(t *testing.T) {
	t.Parallel()
	if n, ok := fixturev1server.ReadBytesMax(fixturev1connect.EchoServiceEchoProcedure); ok {
		t.Fatalf("Echo has a read limit of its own, %d: serve this test through a call that has none", n)
	}
	var calls atomic.Int32
	mux := api.NewMux(logging.New(io.Discard), endpoint.Open)
	api.Mount(mux, fixturev1server.NewEchoServiceHandler, fixturev1server.EchoServer(reached{calls: &calls}))
	ts := endpoint.Serve(mux, logging.New(io.Discard))
	defer ts.Close()
	media := base64.StdEncoding.EncodeToString(make([]byte, window.MediaBytesMax))
	frame := `{"media":"` + media + `","text":""}`
	if len(frame) > api.RequestBytesMax {
		t.Fatalf("a window's media as JSON is %d bytes, over the read limit of %d", len(frame), api.RequestBytesMax)
	}
	for _, tc := range []struct {
		size   int
		status int
	}{{api.RequestBytesMax, http.StatusOK}, {api.RequestBytesMax + 1, http.StatusTooManyRequests}} {
		body := frame[:len(frame)-2] + strings.Repeat("a", tc.size-len(frame)) + `"}`
		res, err := ts.Client().Post(ts.URL+fixturev1connect.EchoServiceEchoProcedure, "application/json",
			strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if err := res.Body.Close(); err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != tc.status {
			t.Errorf("a %d-byte body answered %s, want %d", len(body), res.Status, tc.status)
		}
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("the handler ran %d times, want once: for the body at the limit", n)
	}
}
