package sync

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/procedure"
	"telephone.computer/shared/refusal"
	"telephone.computer/shared/sensitive"
)

const (
	// callOverhead is what every call is allowed beyond its own work: a connection, TLS, the server's quick answer, and
	// a slow network's round trips.
	callOverhead = 20 * time.Second
	// uplinkBytesMin is the slowest uplink, in bytes a second, over which the device still waits for an upload to
	// arrive: 1 Mbit/s, a weak mobile uplink. A window with all its media then takes about two minutes.
	uplinkBytesMin = 125_000
	// interactiveWait is an interactive call's deadline (RFC §7.3): Remember and Generate wait for the model, which a
	// retry joins.
	interactiveWait = time.Minute
	// answerBytesMax bounds the body of an answer the client reads. The longest is GetState's, whose chat keys and
	// members run to some hundreds of kilobytes for a user with thousands of chats assigned one by one; the bound holds
	// several times that, and keeps a broken server from making the core read without end.
	answerBytesMax = 4 << 20
	// deltaSecondsMax is the most delta-seconds, such as a max-age, that a cache counts: RFC 9111 §1.2.2 has it take
	// this value for any greater one, or one it cannot hold.
	deltaSecondsMax = 1 << 31
)

// Client is the core's server client: the Connect clients generated from schema/api, over one HTTP client, each call
// carrying the session token the host's keychain holds, but SignOutToken, which carries the one it is given, and
// running within its own deadline. Nothing relies on a library's default: the HTTP client sets no timeout, so each
// call's deadline alone bounds it.
type Client struct {
	chat  apiv1connect.ChatServiceClient
	state apiv1connect.StateServiceClient
	auth  apiv1connect.AuthServiceClient
	// devices is the calling device's own registration: where our server rings it.
	devices apiv1connect.DeviceServiceClient
	// suggestions answers which messages need a reply and the options a Space has for them, and makes them on a miss.
	suggestions apiv1connect.SuggestionServiceClient
	// givenAuth is auth without authorizeSession: each call carries the token it is given (SignOutToken), reads no
	// keychain, and hands no refusal to the memory windows, since the session it carries is not the keychain's.
	givenAuth apiv1connect.AuthServiceClient
	// device is the device as Start described it, which SignIn names to our server.
	device *corev1.DeviceDescription
	// windows, which New sets, ends the session a call carried that our server refuses as signed out
	// (refuseSession).
	windows *Sync
}

// NewClient returns the client of the server at baseURL (StartRequest.server_url) over transport, which is
// shared/direct's in the core and the strict stub's in tests. baseURL is trusted, as all of Start's request is (RFC
// §8.3): mise.toml makes it, and its tests hold it to https outside the dev tasks. The client follows no redirect:
// Connect would send the request again, the window and the session token with it, wherever one pointed, over plain
// http too. It reads no answer over answerBytesMax, and each call but SignOutToken reads the session token through
// host, within its own deadline. SignIn describes the device as device (StartRequest.device) does. Its calls need the
// memory windows New makes over it.
func NewClient(transport http.RoundTripper, baseURL string, device *corev1.DeviceDescription,
	host corev1.PlatformHostService,
) *Client {
	hc := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	c := &Client{device: device}
	opts := connect.WithClientOptions(connect.WithInterceptors(c.authorizeSession(host)),
		connect.WithReadMaxBytes(answerBytesMax))
	c.chat = apiv1connect.NewChatServiceClient(hc, baseURL, opts)
	c.state = apiv1connect.NewStateServiceClient(hc, baseURL, opts, connect.WithHTTPGet())
	c.auth = apiv1connect.NewAuthServiceClient(hc, baseURL, opts)
	c.devices = apiv1connect.NewDeviceServiceClient(hc, baseURL, opts)
	c.suggestions = apiv1connect.NewSuggestionServiceClient(hc, baseURL, opts)
	c.givenAuth = apiv1connect.NewAuthServiceClient(hc, baseURL,
		connect.WithClientOptions(connect.WithReadMaxBytes(answerBytesMax)))
	return c
}

// FetchState reads the server's state (RFC §7.8) with HTTP GET within callOverhead, naming etag, the ETag of the state
// the device holds ("" for none), in If-None-Match: it returns the state with its ETag, or nil when it is unchanged,
// and how long the answer holds from its receipt, which a 200 and a 304 alike name (parseMaxAge).
func (c *Client) FetchState(ctx context.Context, etag string) (*apiv1.GetStateResponse, string, time.Duration, error) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	ctx, call := connect.NewClientContext(ctx)
	if etag != "" {
		call.RequestHeader().Set("If-None-Match", etag)
	}
	state, err := c.state.GetState(ctx, &apiv1.GetStateRequest{})
	var unchanged *connect.Error
	switch {
	case connect.IsNotModifiedError(err) && errors.As(err, &unchanged):
		// Connect hands a 304's headers to its error alone.
		return nil, etag, parseMaxAge(unchanged.Meta()), nil
	case err != nil:
		return nil, "", 0, err
	}
	return state, call.ResponseHeader().Get("Etag"), parseMaxAge(call.ResponseHeader()), nil
}

// parseMaxAge returns how long an answer holds, as its Cache-Control's max-age names it (RFC 9111 §5.2.2.1): its
// delta-seconds, digits only, up to deltaSecondsMax; or 0, read again before the next use, when it names none or no
// number.
func parseMaxAge(header http.Header) time.Duration {
	for _, value := range header.Values("Cache-Control") {
		for directive := range strings.SplitSeq(value, ",") {
			name, seconds, _ := strings.Cut(strings.TrimSpace(directive), "=")
			if !strings.EqualFold(name, "max-age") {
				continue
			}
			// ParseUint reports a range error at the first digit too many, before it reads the rest.
			n, err := strconv.ParseUint(seconds, 10, 64)
			if err != nil && (!errors.Is(err, strconv.ErrRange) || strings.Trim(seconds, "0123456789") != "") {
				return 0
			}
			return time.Duration(min(n, deltaSecondsMax)) * time.Second
		}
	}
	return 0
}

// UploadWindow hands the server one window (RFC §7.3), within a deadline sized to the request: callOverhead, the
// processing it may wait for, and its bytes at uplinkBytesMin.
func (c *Client) UploadWindow(ctx context.Context, req *apiv1.UploadWindowRequest) (*apiv1.UploadWindowResponse,
	error,
) {
	deadline := callOverhead + time.Duration(req.GetWaitMs())*time.Millisecond + estimateUplink(req)
	ctx, cancel := context.WithTimeout(ctx, deadline)
	defer cancel()
	return c.chat.UploadWindow(ctx, req)
}

// RegisterChats tells the server chats one of the user's linked accounts holds (RFC §7.6), within callOverhead.
func (c *Client) RegisterChats(ctx context.Context, req *apiv1.RegisterChatsRequest) (*apiv1.RegisterChatsResponse,
	error,
) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	return c.chat.RegisterChats(ctx, req)
}

// DeleteSource tells the server messages of a chat were deleted (RFC §7.3), within callOverhead and its bytes at
// uplinkBytesMin: the server's own work is one write and a copy of the user's file to its backup.
func (c *Client) DeleteSource(ctx context.Context, req *apiv1.DeleteSourceRequest) (*apiv1.DeleteSourceResponse,
	error,
) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead+estimateUplink(req))
	defer cancel()
	return c.chat.DeleteSource(ctx, req)
}

// Remember asks the server to remember one message (ME-5), within callOverhead, interactiveWait (an interactive call's
// deadline, RFC §7.3) and its bytes at uplinkBytesMin.
func (c *Client) Remember(ctx context.Context, req *apiv1.RememberRequest) (*apiv1.RememberResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead+interactiveWait+estimateUplink(req))
	defer cancel()
	return c.chat.Remember(ctx, req)
}

// ClearMemories asks the server to delete a chat's memories (ME-6), within callOverhead.
func (c *Client) ClearMemories(ctx context.Context, req *apiv1.ClearMemoriesRequest) (*apiv1.ClearMemoriesResponse,
	error,
) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	return c.chat.ClearMemories(ctx, req)
}

// ReadSuggestions asks the server which of the messages ids names, of the chat keyed chatKey, need a reply, and the
// options the Space keyed spaceKey has for each (SuggestionService.Get), within callOverhead. It returns the flagged
// messages among them, each with its options. Nothing of content goes up: the request names the chat and its messages
// by id.
func (c *Client) ReadSuggestions(ctx context.Context, spaceKey, chatKey string, ids []string) (
	[]*apiv1.FlaggedMessage, error,
) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	res, err := c.suggestions.Get(ctx, &apiv1.SuggestionServiceGetRequest{SpaceId: spaceKey, ChatKey: chatKey,
		MessageIds: ids})
	return res.GetMessages(), err
}

// GenerateOptions asks the server for the options of target, a flagged message of the chat keyed chatKey that the
// Space keyed spaceKey has none for (SuggestionService.Generate), within callOverhead, interactiveWait (an interactive
// call's deadline, RFC §7.3) and its bytes at uplinkBytesMin. The request carries the message with its context, which
// only the phone holds, so the call composes it from core.sqlite as the message stands now
// (store.Store.BuildReplyWindow); ReadSuggestions' ids need no such read. It reports whether it sent anything: not for
// a message changed since it was listed, nor when the read failed, which it fails with. Once sent, it returns the
// options the server made, none when the model found nothing worth suggesting or a change raced the generation, or
// the server's refusal.
func (c *Client) GenerateOptions(ctx context.Context, spaceKey, chatKey string, target store.ReplyTarget) (
	options []*apiv1.SuggestionOption, sent bool, err error,
) {
	req, err := c.windows.store.BuildReplyWindow(ctx, chatKey, spaceKey, target)
	if err != nil || req == nil {
		return nil, false, err
	}
	ctx, cancel := context.WithTimeout(ctx, callOverhead+interactiveWait+estimateUplink(req))
	defer cancel()
	res, err := c.suggestions.Generate(ctx, req)
	return res.GetOptions(), true, err
}

// AskOptions asks the server for options for target, a flagged message of the chat keyed chatKey, from the user's own
// words, from the memories of the Space keyed spaceKey (SuggestionService.Ask), within GenerateOptions' deadline. The
// request is GenerateOptions' with the words (store.Store.BuildAskWindow), and it reports whether it sent anything as
// GenerateOptions does. Once sent, it returns the options the server made for the user alone, none when a change raced
// the answer, or the server's refusal.
func (c *Client) AskOptions(ctx context.Context, spaceKey, chatKey string, target store.ReplyTarget, words string) (
	options []*apiv1.SuggestionOption, sent bool, err error,
) {
	req, err := c.windows.store.BuildAskWindow(ctx, chatKey, spaceKey, target, words)
	if err != nil || req == nil {
		return nil, false, err
	}
	ctx, cancel := context.WithTimeout(ctx, callOverhead+interactiveWait+estimateUplink(req))
	defer cancel()
	res, err := c.suggestions.Ask(ctx, req)
	return res.GetOptions(), true, err
}

// SetPushRegistration tells our server where it rings the device, and asks an endpoint for the linked account req
// names, within callOverhead: DeviceService.SetPushRegistration, whose contract says when it answers unproven. It
// returns whether our server holds the token proven, and the endpoint, a secret from the moment it arrives: empty
// while unproven, and for a call that names no linked account.
func (c *Client) SetPushRegistration(ctx context.Context, req *apiv1.SetPushRegistrationRequest) (proven bool,
	endpoint sensitive.Secret, err error,
) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	res, err := c.devices.SetPushRegistration(ctx, req)
	return res.GetProven(), sensitive.NewSecret(res.GetEndpoint()), err
}

// SignIn signs the device in on our server with an ID token provider issued, which embeds the digest of nonce (RFC
// §7.7), within callOverhead, and returns the session token our server issued. It carries no session
// (procedure.IsSessionFree). The core's provider and device are their own types (schema/core/v1/session.proto,
// lifecycle.proto), which this request alone names in the server's: an unknown one, or Start's device absent, goes as
// unspecified, which our server refuses.
func (c *Client) SignIn(ctx context.Context, provider corev1.SignInProvider, idToken, nonce string) (string, error) {
	req := &apiv1.SignInRequest{IdToken: idToken, Nonce: nonce}
	switch provider {
	case corev1.SignInProvider_SIGN_IN_PROVIDER_APPLE:
		req.Provider = apiv1.Provider_PROVIDER_APPLE
	case corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE:
		req.Provider = apiv1.Provider_PROVIDER_GOOGLE
	case corev1.SignInProvider_SIGN_IN_PROVIDER_DEV:
		req.Provider = apiv1.Provider_PROVIDER_DEV
	case corev1.SignInProvider_SIGN_IN_PROVIDER_UNSPECIFIED:
	}
	req.Device = &apiv1.DeviceDescription{Model: c.device.GetModel()}
	switch c.device.GetPlatform() {
	case corev1.DevicePlatform_DEVICE_PLATFORM_IOS:
		req.Device.Platform = apiv1.Platform_PLATFORM_IOS
	case corev1.DevicePlatform_DEVICE_PLATFORM_ANDROID:
		req.Device.Platform = apiv1.Platform_PLATFORM_ANDROID
	case corev1.DevicePlatform_DEVICE_PLATFORM_UNSPECIFIED:
	}
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	res, err := c.auth.SignIn(ctx, req)
	return res.GetSessionToken(), err
}

// SignOut ends on our server the session the keychain holds, and signs its device out (RFC §7.7), within
// callOverhead. The token stays in the keychain: CloseSession deletes it.
func (c *Client) SignOut(ctx context.Context) (*apiv1.SignOutResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	return c.auth.SignOut(ctx, &apiv1.SignOutRequest{})
}

// SignOutToken ends on our server the session of token, a token the keychain no longer holds, and signs its device out
// (RFC §7.7), within callOverhead. It reads no keychain, and a refusal as signed out ends no session on the device: a
// session the keychain holds now is another one.
func (c *Client) SignOutToken(ctx context.Context, token string) (*apiv1.SignOutResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	ctx, call := connect.NewClientContext(ctx)
	setSessionToken(call.RequestHeader(), token)
	return c.givenAuth.SignOut(ctx, &apiv1.SignOutRequest{})
}

// setSessionToken sets header's Authorization to the session of token, as our server reads it.
func setSessionToken(header http.Header, token string) {
	header.Set("Authorization", "Bearer "+token)
}

func estimateUplink(req proto.Message) time.Duration {
	return time.Duration(proto.Size(req)) * time.Second / uplinkBytesMin
}

// authorizeSession sets each call's Authorization to the session token, read from the host's keychain within the call's
// own deadline. A keychain that holds no token, or an empty one, fails the call with ErrSignedOut before it is sent;
// one that cannot be read, such as before the device's first unlock, fails it with the host's error, and an answer with
// no outcome with errNoOutcome. A call to a method that needs no session
// (procedure.IsSessionFree) carries none, and reads nothing.
//
// It is the one place that reads our server's refusal of the session: a call refused with the SignedOut detail,
// whatever its code or method, fails with errSessionRefused, and hands the session's end to the memory windows' Run
// (refuseSession), so every call that carries the session ends it alike. It counts the token's changes before it reads
// the token, so the count it hands over is never newer than the token the call carried.
func (c *Client) authorizeSession(host corev1.PlatformHostService) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if procedure.IsSessionFree(req.Spec().Procedure) {
				return next(ctx, req)
			}
			changes := c.windows.tokenChanges.Load()
			token, err := readSessionSecret(ctx, host, corev1.Secret_SECRET_SESSION_TOKEN)
			if err != nil {
				return nil, fmt.Errorf("read the session token: %w", err)
			}
			if token == "" {
				return nil, ErrSignedOut
			}
			setSessionToken(req.Header(), token)
			res, err := next(ctx, req)
			if !refusal.FindSignedOut(err) {
				return res, err
			}
			c.windows.refuseSession(changes)
			return nil, fmt.Errorf("%w: %w", errSessionRefused, err)
		}
	}
}
