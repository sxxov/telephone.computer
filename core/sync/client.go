// Package sync is the core's side of our server (RFC §5.7): its one client, the planner that cuts each chat's new
// messages into memory windows, and the upload queue that keeps each window in core.sqlite until the server's receipt.
package sync

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// ErrSignedOut fails a call the device has no session for: the host's keychain holds no session token. A keychain the
// host cannot read is the host's own error, never this one.
var ErrSignedOut = errors.New("the device is signed out: the keychain holds no session token")

const (
	// callOverhead is what every call is allowed beyond its own work: a connection, TLS, the server's quick answer, and
	// a slow network's round trips.
	callOverhead = 20 * time.Second
	// uplinkBytesMin is the slowest uplink, in bytes a second, over which the device still waits for an upload to
	// arrive: 1 Mbit/s, a weak mobile uplink. A window with all its media then takes about two minutes.
	uplinkBytesMin = 125_000
)

// Client is the core's server client: the Connect clients generated from schema/api, over one HTTP client, each call
// carrying the session token the host's keychain holds and running within its own deadline. Nothing relies on a
// library's default: the HTTP client sets no timeout, so each call's deadline alone bounds it.
type Client struct {
	chat apiv1connect.ChatServiceClient
}

// NewClient returns the client of the server at baseURL (StartRequest.server_url) over hc, whose transport is
// shared/direct's in the core and the strict stub's in tests. Each call reads the session token through host, within
// its own deadline.
func NewClient(hc *http.Client, baseURL string, host corev1.PlatformHostService) *Client {
	opts := connect.WithInterceptors(session(host))
	return &Client{chat: apiv1connect.NewChatServiceClient(hc, baseURL, opts)}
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
// deadline. A keychain that holds none fails the call with ErrSignedOut before it is sent; one that cannot be read,
// such as before the device's first unlock, fails it with the host's error.
func session(host corev1.PlatformHostService) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			read, err := host.ReadSecret(ctx, &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
			if err != nil {
				return nil, fmt.Errorf("read the session token: %w", err)
			}
			found := read.GetFound()
			if found == nil {
				return nil, ErrSignedOut
			}
			req.Header().Set("Authorization", "Bearer "+found.GetValue())
			return next(ctx, req)
		}
	}
}
