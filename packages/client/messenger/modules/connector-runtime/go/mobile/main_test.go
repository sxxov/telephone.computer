package mobile

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"testing"
)

var errTestNetworkOffline = errors.New("test network offline")

// TestMain keeps the package offline. Open starts the bridge, and the bridge
// connects every saved WhatsApp login. Without this, the synthetic logins these
// tests save reach the real WhatsApp service whenever the machine is online:
// the reopened client connects, and Close then waits on the service's
// websocket close handshake. Here no external name resolves and no proxy from
// the environment is used, so each source connect fails with a network error,
// as on an offline device. Loopback addresses still work.
func TestMain(m *testing.M) {
	transport, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		fmt.Fprintf(os.Stderr, "default HTTP transport is %T\n", http.DefaultTransport)
		os.Exit(2)
	}
	transport.Proxy = nil
	net.DefaultResolver.PreferGo = true
	net.DefaultResolver.Dial = func(context.Context, string, string) (net.Conn, error) {
		return nil, errTestNetworkOffline
	}
	os.Exit(m.Run())
}
