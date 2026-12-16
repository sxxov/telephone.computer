package player

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync"
)

// pipeNetwork is the player's own network: an HTTP server whose every connection is one net.Pipe, which only its
// clients dial. Nothing listens on a socket, so in a test it runs inside a synctest bubble, and in a replay build no
// client of it reaches anything else. Its clients speak plain HTTP under an https or wss URL: TLS would prove nothing
// on a network no one else is on, and whatsmeow's own trust is the Noise handshake's certificate chain.
type pipeNetwork struct {
	reporter Reporter
	server   *http.Server
	pending  chan net.Conn // each dialled connection's server side, until the server accepts it
	closed   chan struct{}
	once     sync.Once
	serving  sync.WaitGroup
}

// servePipeNetwork serves handler on a new pipe network until close, reporting to reporter a server that stops on its
// own.
func servePipeNetwork(handler http.Handler, reporter Reporter) *pipeNetwork {
	network := &pipeNetwork{reporter: reporter, server: &http.Server{Handler: handler}, pending: make(chan net.Conn),
		closed: make(chan struct{})}
	network.serving.Go(func() {
		if err := network.server.Serve(pipeListener{network}); !errors.Is(err, http.ErrServerClosed) {
			reporter.ReportError("player: the network stopped: %v", err)
		}
	})
	return network
}

// makeClient is an HTTP client whose every request, whatever its host or scheme, reaches the network's server.
func (network *pipeNetwork) makeClient() *http.Client {
	return &http.Client{Transport: &http.Transport{DialContext: network.dial, DialTLSContext: network.dial}}
}

// dial opens a connection to the server: the client's side of a new pipe, whose other side the server accepts.
func (network *pipeNetwork) dial(ctx context.Context, _, _ string) (net.Conn, error) {
	client, server := net.Pipe()
	select {
	case network.pending <- server:
		return client, nil
	case <-network.closed:
	case <-ctx.Done():
	}
	return nil, errors.Join(client.Close(), server.Close(), net.ErrClosed)
}

// close stops the server, closing every connection it has not handed over (a socket's, which closes on its own), and
// waits for it to stop. The server closes the listener itself, once it has marked itself closed, so Serve returns
// ErrServerClosed rather than the listener's error.
func (network *pipeNetwork) close() {
	if err := network.server.Close(); err != nil {
		network.reporter.ReportError("player: closing the network: %v", err)
	}
	network.serving.Wait()
}

// pipeListener is the server's side of the network: it accepts each dialled pipe until the network closes.
type pipeListener struct{ network *pipeNetwork }

func (listener pipeListener) Accept() (net.Conn, error) {
	select {
	case conn := <-listener.network.pending:
		return conn, nil
	case <-listener.network.closed:
		return nil, net.ErrClosed
	}
}

func (listener pipeListener) Close() error {
	listener.network.once.Do(func() { close(listener.network.closed) })
	return nil
}

func (listener pipeListener) Addr() net.Addr { return pipeAddress{} }

// pipeAddress is the address of either end of the network: it has no other.
type pipeAddress struct{}

func (pipeAddress) Network() string { return "pipe" }
func (pipeAddress) String() string  { return "pipe" }
