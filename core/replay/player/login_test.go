package player

import (
	"context"
	"net"
	"net/http"
	"sync"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"

	"telephone.computer/shared/harness/sink"
)

// greetingWrite is the server's write that carries a login's greeting: the socket's upgrade answer is its first, and the
// Noise handshake's server hello its second.
const greetingWrite = 3

// heldConn is the server's side of a pipe whose writes from the from'th on wait until release closes.
type heldConn struct {
	net.Conn
	from    int
	release <-chan struct{}
	mu      sync.Mutex
	writes  int
}

func (c *heldConn) Write(b []byte) (int, error) {
	c.mu.Lock()
	c.writes++
	held := c.writes >= c.from
	c.mu.Unlock()
	if held {
		<-c.release
	}
	return c.Conn.Write(b)
}

// A companion's login is a login, which AwaitCompanion returns and a replay serves on, only once the player has
// written its greeting: WhatsApp's server sends <success> before any message, so a line served on a login the greeting
// has not reached yet would reach the companion first.
func TestALoginIsAwaitedOnlyOnceItsGreetingIsWritten(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the player reported %q", reported)
			}
		}()
		server, err := New(Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup}, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		release := make(chan struct{})
		client := linkHeldDevice(t, server, greetingWrite, release)
		awaited := make(chan error, 1)
		go func() {
			_, err := server.AwaitCompanion(t.Context(), client.Store.GetJID())
			awaited <- err
		}()
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		select {
		case err := <-awaited:
			t.Errorf("AwaitCompanion returned the login, %v, while its greeting was still unwritten", err)
		default:
		}
		close(release)
		synctest.Wait()
		select {
		case err := <-awaited:
			if err != nil {
				t.Error(err)
			}
		default:
			t.Error("AwaitCompanion did not return the login once its greeting was written")
		}
	})
}

// A socket of a network that is away is no login, even while the player has yet to see it close: here its session
// is still listed, its one goroutine held in a write. AwaitCompanion returns no login from the moment SetOffline takes
// the network away, so a replay serves nothing more on that socket.
func TestNoLoginIsAwaitedWhileTheNetworkIsAway(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the player reported %q", reported)
			}
		}()
		server, err := New(Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup}, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		release := make(chan struct{})
		client := linkHeldDevice(t, server, greetingWrite+1, release)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		companion := client.Store.GetJID()
		if _, err := server.AwaitCompanion(t.Context(), companion); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		server.SetOffline(true)
		// A wait whose context has ended reports a login only if one is there at once.
		ended, cancel := context.WithCancel(t.Context())
		cancel()
		if _, err := server.AwaitCompanion(ended, companion); err == nil {
			t.Error("AwaitCompanion returned a login on the socket the network took away")
		}
		close(release)
		client.Disconnect()
	})
}

// linkHeldDevice links a device whose sockets to server hold the server's writes from the from'th on until release
// closes.
func linkHeldDevice(t *testing.T, server *Server, from int, release <-chan struct{}) *whatsmeow.Client {
	dial := func(context.Context, string, string) (net.Conn, error) {
		client, served := makePipe()
		server.network.pending <- &heldConn{Conn: served, from: from, release: release}
		return client, nil
	}
	// As the network's own client does, it speaks plain HTTP under WhatsApp's wss URL.
	server.client = &http.Client{Transport: &http.Transport{DialContext: dial, DialTLSContext: dial}}
	const user = "15550000001"
	client, err := server.LinkDeviceWithLID(user, types.NewADJID(user+"0", types.LIDDomain, 1))
	if err != nil {
		t.Fatal(err)
	}
	return client
}
