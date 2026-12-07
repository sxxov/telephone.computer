// Package backend is our server, as the memory windows (core/sync) meet it, in the core's tests: the server's URL,
// its answers to an upload and to a read of its state, built from the generated types for the strict stub
// (shared/harness/stub). The app they meet is core/harness/app's.
package backend

import (
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/stub"
)

// Server is our server's base URL in every test, which the strict stub matches.
const Server = "https://api.telephone.test"

// User is the user whose session the tests hold, as the server names them.
const User = "u-1"

// ChatKey is the chat the tests' windows come from.
const ChatKey = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

// Receipt is the server's answer that it has made the window's memories.
var Receipt = &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Receipt{Receipt: &apiv1.WindowReceipt{}}}

// AnswerPending is the server's answer that it has no receipt yet, asking for the window again after after.
func AnswerPending(after time.Duration) *apiv1.UploadWindowResponse {
	return &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Pending{
		Pending: &apiv1.WindowPending{RetryAfterMs: uint32(after / time.Millisecond)},
	}}
}

// AnswerUpload is the server answering an upload of req with res, as the generated types encode both.
func AnswerUpload(req *apiv1.UploadWindowRequest, res *apiv1.UploadWindowResponse) (stub.Exchange, error) {
	body, err := proto.Marshal(res)
	if err != nil {
		return stub.Exchange{}, err
	}
	return BuildUploadExchange(req, stub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"}}, Body: body})
}

// RefuseUpload is the server refusing an upload of req with code, as Connect writes the error, with header's fields
// too.
func RefuseUpload(req *apiv1.UploadWindowRequest, code connect.Code, header http.Header) (stub.Exchange, error) {
	refused := connect.NewError(code, errors.New("refused"))
	maps.Copy(refused.Meta(), header)
	res, err := stub.AnswerConnectError(refused)
	if err != nil {
		return stub.Exchange{}, err
	}
	return BuildUploadExchange(req, res)
}

func BuildUploadExchange(req *apiv1.UploadWindowRequest, res stub.Response) (stub.Exchange, error) {
	body, err := proto.Marshal(req)
	return stub.Exchange{
		Request: stub.Request{Method: http.MethodPost, URL: Server + apiv1connect.ChatServiceUploadWindowProcedure,
			Body: body},
		Response: res,
	}, err
}

// MeasureSends is when the strict stub's server was sent each read of its state, at the URL AnswerState answers, and
// each upload, as long after start.
func MeasureSends(stubbed *http.Client, start time.Time) (reads, uploads []time.Duration, err error) {
	state, err := stub.FormatConnectGetURL(Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return nil, nil, err
	}
	for _, sent := range stub.ListSent(stubbed) {
		switch sent.URL {
		case Server + apiv1connect.ChatServiceUploadWindowProcedure:
			uploads = append(uploads, sent.At.Sub(start))
		case state:
			reads = append(reads, sent.At.Sub(start))
		}
	}
	return reads, uploads, nil
}

// MakePaidState is User's state at version, whose one Space, paid for with no end, assigns keys, which the server
// funds.
func MakePaidState(version uint64, keys ...string) *apiv1.GetStateResponse {
	return &apiv1.GetStateResponse{StateVersion: version, UserId: User,
		Spaces: []*apiv1.Space{{Id: "s", Entitlement: &apiv1.Entitlement{}, Chats: keys}},
		Funded: &apiv1.FundedChats{Keys: slices.Compact(slices.Sorted(slices.Values(keys)))}}
}

// DeriveETag is the entity tag the tests' server answers state under: the whole answer's deterministic encoding, in
// hex. It is as opaque to the core as the server's digest of the answer, and like it changes with any change to the
// answer, a paid period's end with no new version included.
func DeriveETag(state *apiv1.GetStateResponse) (string, error) {
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(state)
	return strconv.Quote(hex.EncodeToString(encoded)), err
}

// AnswerState is the server answering a read of its state, with HTTP GET, whose If-None-Match names etag ("" for none):
// with state, under its ETag, or, when state is nil, with Not Modified. Either answer holds for maxAge, in whole
// seconds, as its Cache-Control says.
func AnswerState(etag string, state *apiv1.GetStateResponse, maxAge time.Duration) (stub.Exchange, error) {
	url, err := stub.FormatConnectGetURL(Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return stub.Exchange{}, err
	}
	named := func(header http.Header, _ []byte) error {
		if got := header.Get("If-None-Match"); got != etag {
			return fmt.Errorf("If-None-Match is %q, want %q", got, etag)
		}
		return nil
	}
	held := "private, max-age=" + strconv.FormatInt(int64(maxAge/time.Second), 10)
	res := stub.Response{Status: http.StatusNotModified, Header: http.Header{"Etag": {etag}, "Cache-Control": {held}}}
	if state != nil {
		body, err1 := proto.Marshal(state)
		tag, err2 := DeriveETag(state)
		if err := errors.Join(err1, err2); err != nil {
			return stub.Exchange{}, err
		}
		res = stub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"},
			"Etag": {tag}, "Cache-Control": {held}}, Body: body}
	}
	return stub.Expect(http.MethodGet, url, named, res), nil
}

// FailState is the server failing a read of its state, whatever its If-None-Match names, with an HTTP status and no
// body, as a proxy in front of it may.
func FailState(status int) (stub.Exchange, error) {
	return RefuseState(stub.Response{Status: status})
}

// RefuseState is the server refusing a read of its state, whatever its If-None-Match names, with res.
func RefuseState(res stub.Response) (stub.Exchange, error) {
	url, err := stub.FormatConnectGetURL(Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return stub.Exchange{}, err
	}
	anyTag := func(http.Header, []byte) error { return nil }
	return stub.Expect(http.MethodGet, url, anyTag, res), nil
}

// RefuseSignedOut is the server's session gate refusing a call whose session is not live, as of a device revoked,
// signed out or deleted: Unauthenticated with the SignedOut detail, as server/identity/session writes it.
func RefuseSignedOut() (stub.Response, error) {
	detail, err := connect.NewErrorDetail(&apiv1.SignedOut{})
	if err != nil {
		return stub.Response{}, err
	}
	refused := connect.NewError(connect.CodeUnauthenticated, errors.New("refused"))
	refused.AddDetail(detail)
	return stub.AnswerConnectError(refused)
}

// RefuseUnauthenticated is the server refusing a call with Unauthenticated and no detail, as it refuses a provider's
// token while the session lives.
func RefuseUnauthenticated() (stub.Response, error) {
	return stub.AnswerConnectError(connect.NewError(connect.CodeUnauthenticated, errors.New("refused")))
}
