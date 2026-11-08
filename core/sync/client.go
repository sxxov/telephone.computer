// Package sync is the core's side of our server (RFC §5.7): its one client, the planner that cuts each chat's new
// messages into memory windows, and the upload queue that keeps each window in core.sqlite until the server's receipt.
package sync

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"net/url"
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
	// answerBytesMax bounds the body of an answer the client reads. The longest is GetState's, whose chat keys and
	// members run to some hundreds of kilobytes for a user with thousands of chats assigned one by one; the bound holds
	// several times that, and keeps a broken server from making the core read without end.
	answerBytesMax = 4 << 20
)

// Client is the core's server client: the Connect clients generated from schema/api, over one HTTP client, each call
// carrying the session token the host's keychain holds and running within its own deadline. Nothing relies on a
// library's default: the HTTP client sets no timeout, so each call's deadline alone bounds it.
type Client struct {
	chat  apiv1connect.ChatServiceClient
	state apiv1connect.StateServiceClient
}

// NewClient returns the client of the server at baseURL (StartRequest.server_url) over transport, which is
// shared/direct's in the core and the strict stub's in tests. It calls a server servable allows alone, and follows no
// redirect: Connect would send the request again, the window and the session token with it, wherever one pointed,
// over plain http too. It reads no answer over answerBytesMax, and each call reads the session token through host,
// within its own deadline.
func NewClient(transport http.RoundTripper, baseURL string, host corev1.PlatformHostService) (*Client, error) {
	if err := servable(baseURL, devServer); err != nil {
		return nil, err
	}
	hc := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	opts := connect.WithClientOptions(connect.WithInterceptors(session(host)), connect.WithReadMaxBytes(answerBytesMax))
	return &Client{chat: apiv1connect.NewChatServiceClient(hc, baseURL, opts),
		state: apiv1connect.NewStateServiceClient(hc, baseURL, opts, connect.WithHTTPGet())}, nil
}

// GetState reads the server's state (RFC §7.8) with HTTP GET within callOverhead, naming etag, the ETag of the state
// the device holds ("" for none), in If-None-Match: it returns the state with its ETag, or nil when it is unchanged.
func (c *Client) GetState(ctx context.Context, etag string) (*apiv1.GetStateResponse, string, error) {
	ctx, cancel := context.WithTimeout(ctx, callOverhead)
	defer cancel()
	ctx, call := connect.NewClientContext(ctx)
	if etag != "" {
		call.RequestHeader().Set("If-None-Match", etag)
	}
	state, err := c.state.GetState(ctx, &apiv1.GetStateRequest{})
	switch {
	case connect.IsNotModifiedError(err):
		return nil, etag, nil
	case err != nil:
		return nil, "", err
	}
	return state, call.ResponseHeader().Get("Etag"), nil
}

// emulatorHost is the address at which an Android emulator reaches its host's loopback.
var emulatorHost = netip.AddrFrom4([4]byte{10, 0, 2, 2})

// servable fails unless the core may call the server at baseURL: over https, or, in a dev build (dev), over plain
// http to the host's loopback, by name, by address, or as an Android emulator reaches it (emulatorHost). Nothing else
// keeps the core's calls off plain http: its net/http is outside both iOS's App Transport Security and Android's
// cleartext policy.
func servable(baseURL string, dev bool) error {
	u, err := url.Parse(baseURL)
	if err != nil {
		return fmt.Errorf("the server's URL: %w", err)
	}
	if u.Host == "" {
		return errors.New("the server's URL names no host")
	}
	if u.Scheme == "https" {
		return nil
	}
	if !dev || u.Scheme != "http" {
		return fmt.Errorf("the server's URL is %s, not https", u.Scheme)
	}
	if host := u.Hostname(); host != "localhost" {
		addr, err := netip.ParseAddr(host)
		if err != nil || !addr.Unmap().IsLoopback() && addr != emulatorHost {
			return errors.New("a dev build calls a server over plain http on its own host alone")
		}
	}
	return nil
}

// UploadWindow hands the server one window (RFC §7.3), within a deadline sized to the request: callOverhead, the
// processing it may wait for, and its bytes at uplinkBytesMin.
func (c *Client) UploadWindow(ctx context.Context, req *apiv1.UploadWindowRequest) (*apiv1.UploadWindowResponse,
	error,
) {
	deadline := callOverhead + time.Duration(req.GetWaitMs())*time.Millisecond +
		time.Duration(proto.Size(req))*time.Second/uplinkBytesMin
	ctx, cancel := context.WithTimeout(ctx, deadline)
	defer cancel()
	return c.chat.UploadWindow(ctx, req)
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
