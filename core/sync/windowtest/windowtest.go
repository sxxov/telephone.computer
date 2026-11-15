// Package windowtest is our server and the app, as the memory windows (core/sync) meet them, in the core's tests: the
// server's URL, its answers to an upload and to a read of its state, built from the generated types for the strict
// stub (shared/httpstub), and the platform host, through the generated client.
package windowtest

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

	corev1 "telephone.computer/core/api/gen/core/v1"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
)

// Server is our server's base URL in every test, which the strict stub matches.
const Server = "https://api.telephone.test"

// User is the user whose session the tests hold, as the server names them.
const User = "u-1"

// ChatKey is the chat the tests' windows come from.
const ChatKey = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

// ErrLocked is a keychain the app cannot read, as before the device's first unlock.
var ErrLocked = errors.New("the keychain is locked")

// Host answers the platform host's calls as the app does: the session token, or none, or a keychain it cannot read,
// or, as no app should, an answer with no outcome; and the device's time zone, UTC unless it names one.
type Host struct {
	Token  string // "" for none
	Locked bool
	Unset  bool
	Zone   string
}

// Client is h through the generated client, as the core calls the app.
func (h Host) Client() corev1.PlatformHostService {
	return corev1.NewPlatformHostServiceClient(h.Call)
}

// Call answers a platform host method as the app's host does across the binding, encoded.
func (h Host) Call(procedure string, _ []byte) ([]byte, error) {
	switch procedure {
	case corev1.PlatformHostServiceReadSecretProcedure:
		switch {
		case h.Locked:
			return nil, ErrLocked
		case h.Unset:
			return proto.Marshal(&corev1.ReadSecretResponse{})
		case h.Token == "":
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
			})
		}
		return proto.Marshal(&corev1.ReadSecretResponse{
			Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: h.Token}},
		})
	case corev1.PlatformHostServiceTimeZoneProcedure:
		zone := h.Zone
		if zone == "" {
			zone = "UTC"
		}
		return proto.Marshal(&corev1.TimeZoneResponse{Name: zone})
	}
	return nil, fmt.Errorf("the tests' host does not answer %s", procedure)
}

// Receipt is the server's answer that it has made the window's memories.
var Receipt = &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Receipt{Receipt: &apiv1.WindowReceipt{}}}

// PendingAfter is the server's answer that it has no receipt yet, asking for the window again after after.
func PendingAfter(after time.Duration) *apiv1.UploadWindowResponse {
	return &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Pending{
		Pending: &apiv1.WindowPending{RetryAfterMs: uint32(after / time.Millisecond)},
	}}
}

// Answer is the server answering an upload of req with res, as the generated types encode both.
func Answer(req *apiv1.UploadWindowRequest, res *apiv1.UploadWindowResponse) (httpstub.Exchange, error) {
	body, err := proto.Marshal(res)
	if err != nil {
		return httpstub.Exchange{}, err
	}
	return Upload(req, httpstub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"}}, Body: body})
}

// Refuse is the server refusing an upload of req with code, as Connect writes the error, with header's fields too.
func Refuse(req *apiv1.UploadWindowRequest, code connect.Code, header http.Header) (httpstub.Exchange, error) {
	refused := connect.NewError(code, errors.New("refused"))
	maps.Copy(refused.Meta(), header)
	res, err := httpstub.ConnectError(refused)
	if err != nil {
		return httpstub.Exchange{}, err
	}
	return Upload(req, res)
}

// Upload is an upload of req answered by res.
func Upload(req *apiv1.UploadWindowRequest, res httpstub.Response) (httpstub.Exchange, error) {
	body, err := proto.Marshal(req)
	return httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodPost, URL: Server + apiv1connect.ChatServiceUploadWindowProcedure,
			Body: body},
		Response: res,
	}, err
}

// Sent is when the strict stub's server was sent each read of its state, at the URL State answers, and each upload, as
// long after start.
func Sent(stub *http.Client, start time.Time) (reads, uploads []time.Duration, err error) {
	state, err := httpstub.GetURL(Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return nil, nil, err
	}
	for _, sent := range httpstub.SentTo(stub) {
		switch sent.URL {
		case Server + apiv1connect.ChatServiceUploadWindowProcedure:
			uploads = append(uploads, sent.At.Sub(start))
		case state:
			reads = append(reads, sent.At.Sub(start))
		}
	}
	return reads, uploads, nil
}

// Paid is User's state at version, whose one Space, paid for with no end, assigns keys, which the server funds.
func Paid(version uint64, keys ...string) *apiv1.GetStateResponse {
	return &apiv1.GetStateResponse{StateVersion: version, UserId: User,
		Spaces: []*apiv1.Space{{Id: "s", Entitlement: &apiv1.Entitlement{}, Chats: keys}},
		Funded: &apiv1.FundedChats{Keys: slices.Compact(slices.Sorted(slices.Values(keys)))}}
}

// ETag is the entity tag the tests' server answers state under: the whole answer's deterministic encoding, in hex. It
// is as opaque to the core as the server's digest of the answer, and like it changes with any change to the answer, a
// paid period's end with no new version included.
func ETag(state *apiv1.GetStateResponse) (string, error) {
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(state)
	return strconv.Quote(hex.EncodeToString(encoded)), err
}

// State is the server answering a read of its state, with HTTP GET, whose If-None-Match names etag ("" for none):
// with state, under its ETag, or, when state is nil, with Not Modified. Either answer holds for maxAge, in whole
// seconds, as its Cache-Control says.
func State(etag string, state *apiv1.GetStateResponse, maxAge time.Duration) (httpstub.Exchange, error) {
	url, err := httpstub.GetURL(Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return httpstub.Exchange{}, err
	}
	named := func(header http.Header, _ []byte) error {
		if got := header.Get("If-None-Match"); got != etag {
			return fmt.Errorf("If-None-Match is %q, want %q", got, etag)
		}
		return nil
	}
	held := "private, max-age=" + strconv.FormatInt(int64(maxAge/time.Second), 10)
	res := httpstub.Response{Status: http.StatusNotModified, Header: http.Header{"Etag": {etag}, "Cache-Control": {held}}}
	if state != nil {
		body, err1 := proto.Marshal(state)
		tag, err2 := ETag(state)
		if err := errors.Join(err1, err2); err != nil {
			return httpstub.Exchange{}, err
		}
		res = httpstub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"},
			"Etag": {tag}, "Cache-Control": {held}}, Body: body}
	}
	return httpstub.Checked(http.MethodGet, url, named, res), nil
}

// StateFailed is the server failing a read of its state, whatever its If-None-Match names, with an HTTP status and no
// body, as a proxy in front of it may.
func StateFailed(status int) (httpstub.Exchange, error) {
	url, err := httpstub.GetURL(Server, apiv1connect.StateServiceGetStateProcedure, &apiv1.GetStateRequest{})
	if err != nil {
		return httpstub.Exchange{}, err
	}
	anyTag := func(http.Header, []byte) error { return nil }
	return httpstub.Checked(http.MethodGet, url, anyTag, httpstub.Response{Status: status}), nil
}
