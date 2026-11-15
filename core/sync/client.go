// Package sync is the core's side of our server (RFC §5.7): its one client, the planner that cuts each chat's new
// messages into memory windows, and the upload queue that keeps each window in core.sqlite until the server's receipt.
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
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/procedure"
)

// ErrSignedOut fails a call the device has no session for: the host's keychain holds no session token. A keychain the
// host cannot read is the host's own error, never this one.
var ErrSignedOut = errors.New("the device is signed out: the keychain holds no session token")

// errNoOutcome fails a call whose read of the session token the host answered with no outcome, neither the token nor
// its absence.
var errNoOutcome = errors.New("the host's answer to the session token's read has no outcome")

const (
	// callOverhead is what every call is allowed beyond its own work: a connection, TLS, the server's quick answer, and
	// a slow network's round trips.
	callOverhead = 20 * time.Second
	// uplinkBytesMin is the slowest uplink, in bytes a second, over which the device still waits for an upload to
	// arrive: 1 Mbit/s, a weak mobile uplink. A window with all its media then takes about two minutes.
	uplinkBytesMin = 125_000
	// rememberWait is an interactive call's deadline (RFC §7.3): Remember waits for the model, which a retry joins.
	rememberWait = time.Minute
	// answerBytesMax bounds the body of an answer the client reads. The longest is GetState's, whose chat keys and
	// members run to some hundreds of kilobytes for a user with thousands of chats assigned one by one; the bound holds
	// several times that, and keeps a broken server from making the core read without end.
	answerBytesMax = 4 << 20
	// deltaSecondsMax is the most delta-seconds, such as a max-age, that a cache counts: RFC 9111 §1.2.2 has it take
	// 2^31 for any greater value, or one it cannot hold.
	deltaSecondsMax = 1 << 31
)

// Client is the core's server client: the Connect clients generated from schema/api, over one HTTP client, each call
// carrying the session token the host's keychain holds and running within its own deadline. Nothing relies on a
// library's default: the HTTP client sets no timeout, so each call's deadline alone bounds it.
type Client struct {
	chat  apiv1connect.ChatServiceClient
	state apiv1connect.StateServiceClient
}

// NewClient returns the client of the server at baseURL (StartRequest.server_url) over transport, which is
// shared/direct's in the core and the strict stub's in tests. baseURL is trusted, as all of Start's request is (RFC
// §8.3): mise.toml makes it, and its tests hold it to https outside the dev tasks. The client follows no redirect:
// Connect would send the request again, the window and the session token with it, wherever one pointed, over plain
// http too. It reads no answer over answerBytesMax, and each call reads the session token through host, within its
// own deadline.
func NewClient(transport http.RoundTripper, baseURL string, host corev1.PlatformHostService) *Client {
	hc := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	opts := connect.WithClientOptions(connect.WithInterceptors(session(host)), connect.WithReadMaxBytes(answerBytesMax))
	return &Client{chat: apiv1connect.NewChatServiceClient(hc, baseURL, opts),
		state: apiv1connect.NewStateServiceClient(hc, baseURL, opts, connect.WithHTTPGet())}
}

// GetState reads the server's state (RFC §7.8) with HTTP GET within callOverhead, naming etag, the ETag of the state
// the device holds ("" for none), in If-None-Match: it returns the state with its ETag, or nil when it is unchanged,
// and how long the answer holds from its receipt, which a 200 and a 304 alike name (maxAge).
func (c *Client) GetState(ctx context.Context, etag string) (*apiv1.GetStateResponse, string, time.Duration, error) {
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
		return nil, etag, maxAge(unchanged.Meta()), nil
	case err != nil:
		return nil, "", 0, err
	}
	return state, call.ResponseHeader().Get("Etag"), maxAge(call.ResponseHeader()), nil
}

// maxAge is how long an answer holds, as its Cache-Control's max-age names it (RFC 9111 §5.2.2.1): its delta-seconds,
// digits only, up to deltaSecondsMax; or 0, read again before the next use, when it names none or no number.
func maxAge(header http.Header) time.Duration {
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
	deadline := callOverhead + time.Duration(req.GetWaitMs())*time.Millisecond + uplink(req)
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
	ctx, cancel := context.WithTimeout(ctx, callOverhead+uplink(req))
	defer cancel()
	return c.chat.DeleteSource(ctx, req)
}

// Remember asks the server to remember one message (ME-5), within callOverhead, rememberWait (an interactive call's
// deadline, RFC §7.3) and its bytes at uplinkBytesMin.
func (c *Client) Remember(ctx context.Context, req *apiv1.RememberRequest) (*apiv1.RememberResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead+rememberWait+uplink(req))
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

// uplink is how long req's bytes take at uplinkBytesMin.
func uplink(req proto.Message) time.Duration {
	return time.Duration(proto.Size(req)) * time.Second / uplinkBytesMin
}

// session sets each call's Authorization to the session token, read from the host's keychain within the call's own
// deadline. A keychain that holds none (Missing) fails the call with ErrSignedOut before it is sent; one that cannot be
// read, such as before the device's first unlock, fails it with the host's error, and an answer with no outcome with
// errNoOutcome. Only Missing signs the device out. A call to a method that needs no session (procedure.SessionFree)
// carries none, and reads nothing.
func session(host corev1.PlatformHostService) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if procedure.SessionFree(req.Spec().Procedure) {
				return next(ctx, req)
			}
			read, err := host.ReadSecret(ctx, &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
			if err != nil {
				return nil, fmt.Errorf("read the session token: %w", err)
			}
			switch outcome := read.GetOutcome().(type) {
			case *corev1.ReadSecretResponse_Found_:
				req.Header().Set("Authorization", "Bearer "+outcome.Found.GetValue())
				return next(ctx, req)
			case *corev1.ReadSecretResponse_Missing_:
				return nil, ErrSignedOut
			}
			return nil, errNoOutcome
		}
	}
}
