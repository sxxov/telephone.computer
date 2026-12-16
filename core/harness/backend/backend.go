// Package backend is our server, as the core's server client (core/sync) meets it, in the core's tests: the server's
// URL, its answers to an upload, to a read of its state, to a sign-in or sign-out, to a push registration, to a read of
// a chat's suggestions and to a generation or an ask of a message's options, built from the generated types for the
// strict stub (shared/harness/stub). The app they meet is core/harness/app's.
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
	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"google.golang.org/protobuf/proto"

	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/identity/dev"
	"telephone.computer/shared/refusal"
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
	answer, err := answerProto(res)
	if err != nil {
		return stub.Exchange{}, err
	}
	return BuildUploadExchange(req, answer)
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

// ExpectUpload is the server taking an upload of any window of the chat keyed chatKey, answered with res: for a test
// whose windows are cut from messages a network sent, whose ids and times it does not choose.
func ExpectUpload(chatKey string, res *apiv1.UploadWindowResponse) (stub.Exchange, error) {
	answer, err := answerProto(res)
	return stub.Expect(http.MethodPost, Server+apiv1connect.ChatServiceUploadWindowProcedure,
		func(_ http.Header, body []byte) error {
			req := &apiv1.UploadWindowRequest{}
			if err := proto.Unmarshal(body, req); err != nil {
				return err
			}
			if req.GetChatKey() != chatKey {
				return errors.New("an upload of another chat")
			}
			return nil
		}, answer), err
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
// signed out or deleted, as server/identity/session builds it (shared/refusal).
func RefuseSignedOut() (stub.Response, error) {
	return stub.AnswerConnectError(refusal.BuildSignedOut())
}

// RefuseUnauthenticated is the server refusing a call with Unauthenticated and no detail, as it refuses a provider's
// token while the session lives.
func RefuseUnauthenticated() (stub.Response, error) {
	return stub.AnswerConnectError(connect.NewError(connect.CodeUnauthenticated, errors.New("refused")))
}

// ExpectSignIn is the server taking a SignIn whose request check passes, answered by res. The request's nonce is new
// on every send, so check judges the decoded request in place of a body matched whole.
func ExpectSignIn(check func(*apiv1.SignInRequest) error, res stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, Server+apiv1connect.AuthServiceSignInProcedure,
		func(_ http.Header, body []byte) error {
			req := &apiv1.SignInRequest{}
			if err := proto.Unmarshal(body, req); err != nil {
				return err
			}
			return check(req)
		}, res)
}

// CheckDevToken returns the subject token names when it is a dev token (shared/identity/dev) signed with key, for
// dev.Issuer and dev.Audience, valid at now, carrying the digest of nonce, as our server checks a dev sign-in. It
// allows no clock skew: the core that signs and the test that checks read one clock.
func CheckDevToken(key []byte, token, nonce string, now time.Time) (string, error) {
	tok, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{jose.HS256})
	if err != nil {
		return "", err
	}
	var got struct {
		jwt.Claims
		Nonce string `json:"nonce"`
	}
	if err := tok.Claims(key, &got); err != nil {
		return "", err
	}
	switch {
	case got.Issuer != dev.Issuer:
		return "", fmt.Errorf("the dev token names the issuer %q", got.Issuer)
	case got.Expiry == nil:
		return "", errors.New("the dev token never expires")
	case got.Nonce != digest.Sum(digest.SignInNonce, nonce):
		return "", errors.New("the dev token carries another nonce's digest")
	}
	if err := got.ValidateWithLeeway(jwt.Expected{AnyAudience: []string{dev.Audience}, Time: now}, 0); err != nil {
		return "", err
	}
	return got.Subject, nil
}

// AnswerSignIn is the server signing a device in with the session token it issued.
func AnswerSignIn(token string) (stub.Response, error) {
	return answerProto(&apiv1.SignInResponse{SessionToken: token})
}

// ExpectPushProof is the server taking the SetPushRegistration that names no linked account, for token at FCM, echoing
// challenge ("" for none), answered proven or, having sent the token a challenge doorbell, unproven.
func ExpectPushProof(token, challenge string, proven bool) (stub.Exchange, error) {
	res, err := answerProto(&apiv1.SetPushRegistrationResponse{Proven: proven})
	return expectPushRegistration(func(req *apiv1.SetPushRegistrationRequest) error {
		if req.GetLogin() != "" || req.GetToken() != token || req.GetChallenge() != challenge ||
			req.GetGateway() != apiv1.PushGateway_PUSH_GATEWAY_FCM {
			return errors.New("not the proof of the token at FCM with the challenge")
		}
		return nil
	}, res), err
}

// ExpectPushEndpoint is the server taking a linked account's SetPushRegistration for token at FCM, whatever reference
// the core minted for it, answered by res. ListPushReferences reads the references.
func ExpectPushEndpoint(token string, res stub.Response) stub.Exchange {
	return expectPushRegistration(func(req *apiv1.SetPushRegistrationRequest) error {
		if req.GetLogin() == "" || req.GetToken() != token || req.GetChallenge() != "" ||
			req.GetGateway() != apiv1.PushGateway_PUSH_GATEWAY_FCM {
			return errors.New("not a linked account's call for the token at FCM")
		}
		return nil
	}, res)
}

// ListPushReferences returns the linked-account reference each SetPushRegistration the stubbed server was sent names,
// in order, skipping the calls that name none.
func ListPushReferences(stubbed *http.Client) ([]string, error) {
	var references []string
	for _, sent := range stub.ListSent(stubbed) {
		if sent.URL != Server+apiv1connect.DeviceServiceSetPushRegistrationProcedure {
			continue
		}
		req := &apiv1.SetPushRegistrationRequest{}
		if err := proto.Unmarshal([]byte(sent.Body), req); err != nil {
			return nil, err
		}
		if req.GetLogin() != "" {
			references = append(references, req.GetLogin())
		}
	}
	return references, nil
}

// AnswerPushEndpoint is the server giving a linked account endpoint.
func AnswerPushEndpoint(endpoint string) (stub.Response, error) {
	return answerProto(&apiv1.SetPushRegistrationResponse{Proven: true, Endpoint: endpoint})
}

// expectPushRegistration is the server taking a SetPushRegistration whose decoded request check passes, answered by
// res.
func expectPushRegistration(check func(*apiv1.SetPushRegistrationRequest) error, res stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, Server+apiv1connect.DeviceServiceSetPushRegistrationProcedure,
		func(_ http.Header, body []byte) error {
			req := &apiv1.SetPushRegistrationRequest{}
			if err := proto.Unmarshal(body, req); err != nil {
				return err
			}
			return check(req)
		}, res)
}

// ExpectSuggestions is the server taking a SuggestionService.Get whose decoded request check passes, answered by res.
func ExpectSuggestions(check func(*apiv1.SuggestionServiceGetRequest) error, res stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, Server+apiv1connect.SuggestionServiceGetProcedure,
		func(_ http.Header, body []byte) error {
			req := &apiv1.SuggestionServiceGetRequest{}
			if err := proto.Unmarshal(body, req); err != nil {
				return err
			}
			return check(req)
		}, res)
}

// AnswerSuggestions is the server answering a SuggestionService.Get with res.
func AnswerSuggestions(res *apiv1.SuggestionServiceGetResponse) (stub.Response, error) {
	return answerProto(res)
}

// ExpectGenerate is the server taking a SuggestionService.Generate whose decoded request check passes, answered by res.
func ExpectGenerate(check func(*apiv1.GenerateRequest) error, res stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, Server+apiv1connect.SuggestionServiceGenerateProcedure,
		func(_ http.Header, body []byte) error {
			req := &apiv1.GenerateRequest{}
			if err := proto.Unmarshal(body, req); err != nil {
				return err
			}
			return check(req)
		}, res)
}

// AnswerGenerate is the server answering a SuggestionService.Generate with res.
func AnswerGenerate(res *apiv1.GenerateResponse) (stub.Response, error) {
	return answerProto(res)
}

// ExpectAsk is the server taking a SuggestionService.Ask whose decoded request check passes, answered by res.
func ExpectAsk(check func(*apiv1.AskRequest) error, res stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, Server+apiv1connect.SuggestionServiceAskProcedure,
		func(_ http.Header, body []byte) error {
			req := &apiv1.AskRequest{}
			if err := proto.Unmarshal(body, req); err != nil {
				return err
			}
			return check(req)
		}, res)
}

// AnswerAsk is the server answering a SuggestionService.Ask with res.
func AnswerAsk(res *apiv1.AskResponse) (stub.Response, error) {
	return answerProto(res)
}

// RefuseSuggestions is the server refusing a SuggestionService call, Get, Generate or Ask, with code, as Connect writes the
// error: as for a chat the Space no longer shares (PermissionDenied), a month spent (ResourceExhausted), or when it is
// down (Unavailable).
func RefuseSuggestions(code connect.Code) (stub.Response, error) {
	return stub.AnswerConnectError(connect.NewError(code, errors.New("refused")))
}

// BuildSignOutExchange is the server taking a SignOut, answered by res.
func BuildSignOutExchange(res stub.Response) (stub.Exchange, error) {
	body, err := proto.Marshal(&apiv1.SignOutRequest{})
	return stub.Exchange{
		Request:  stub.Request{Method: http.MethodPost, URL: Server + apiv1connect.AuthServiceSignOutProcedure, Body: body},
		Response: res,
	}, err
}

// AnswerSignOut is the server signing the session's device out.
func AnswerSignOut() (stub.Exchange, error) {
	res, err := answerProto(&apiv1.SignOutResponse{})
	if err != nil {
		return stub.Exchange{}, err
	}
	return BuildSignOutExchange(res)
}

func answerProto(res proto.Message) (stub.Response, error) {
	body, err := proto.Marshal(res)
	return stub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}}, Body: body},
		err
}
