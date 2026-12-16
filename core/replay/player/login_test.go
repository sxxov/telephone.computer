package player

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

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

// lostConn is the server's side of a pipe whose writes fail once lost is set, as a socket's do once its peer is gone.
// Its close waits until release closes, so the session's read, and its listing, last until then.
type lostConn struct {
	net.Conn
	lost    atomic.Bool
	release <-chan struct{}
}

func (c *lostConn) Write(b []byte) (int, error) {
	if c.lost.Load() {
		return 0, &net.OpError{Op: "write", Net: "pipe", Err: errPeerClosed}
	}
	return c.Conn.Write(b)
}

func (c *lostConn) Close() error {
	go func() {
		<-c.release
		_ = c.Conn.Close()
	}()
	return nil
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
		// The held write is <success> itself: the handshake is done and the login is not.
		if !client.IsConnected() || client.IsLoggedIn() {
			t.Errorf("at the held write the client is connected %t and logged in %t; want connected, not logged in",
				client.IsConnected(), client.IsLoggedIn())
		}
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

// While the network is away no socket is a login, though one is listed and open: recordReceipt and SetOffline mark
// the network away before either closes a socket, and from that moment a replay serves nothing more.
func TestNoLoginIsFoundWhileTheNetworkIsAway(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server, err := New(Reporter{ReportError: t.Errorf, RegisterCleanup: t.Cleanup}, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		client := linkDeviceOver(t, server, func(conn net.Conn) net.Conn { return conn })
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		companion := client.Store.GetJID()
		login, err := server.AwaitCompanion(t.Context(), companion)
		if err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		server.mu.Lock()
		open := server.isLoginOpenLocked(login)
		server.offline = true
		found := server.findLoginLocked(companion)
		server.offline = false
		server.mu.Unlock()
		if !open {
			t.Fatal("the login was not open before the network went away")
		}
		if found != nil {
			t.Error("findLoginLocked found a login while the network was away")
		}
		client.Disconnect()
	})
}

// A socket a write found closed is no login, though its session stays listed until its read fails: a replay that
// served the line again on it would advance its ratchet, and keep another blob, for a companion that reads neither.
func TestNoLoginIsAwaitedOnASocketAWriteFoundClosed(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server, err := New(Reporter{ReportError: t.Errorf, RegisterCleanup: t.Cleanup}, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		release := make(chan struct{})
		var served *lostConn
		client := linkDeviceOver(t, server, func(conn net.Conn) net.Conn {
			served = &lostConn{Conn: conn, release: release}
			return served
		})
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		companion := client.Store.GetJID()
		if _, err := server.AwaitCompanion(t.Context(), companion); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		served.lost.Store(true)
		receipt := &events.Receipt{MessageSource: types.MessageSource{Sender: companion}, MessageIDs: []string{"3EB0000000000001"}}
		if err := server.ServeReceipt(companion, receipt); !errors.Is(err, ErrLoginClosed) {
			t.Fatalf("serving on a socket whose write fails ended with %v; want %v", err, ErrLoginClosed)
		}
		ended, cancel := context.WithCancel(t.Context())
		cancel()
		if _, err := server.AwaitCompanion(ended, companion); err == nil {
			t.Error("AwaitCompanion returned the login whose socket a write found closed")
		}
		close(release)
		client.Disconnect()
	})
}

// A socket is listed from its accept, but names its companion, and has its transport, only once the companion has
// logged in. A device still pairing names none, so asking for the empty JID's login finds no login there, as for any
// companion that has none.
func TestAPairingSocketIsNoLogin(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server, err := New(Reporter{ReportError: t.Errorf, RegisterCleanup: t.Cleanup}, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := server.AddPhone("15550000001"); err != nil {
			t.Fatal(err)
		}
		client, err := server.OpenUnlinkedDevice()
		if err != nil {
			t.Fatal(err)
		}
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		receipt := &events.Receipt{MessageIDs: []string{"3EB0000000000001"}}
		if err := server.ServeReceipt(types.EmptyJID, receipt); !errors.Is(err, ErrNoLogin) {
			t.Errorf("serving the empty JID while a device pairs ended with %v; want %v", err, ErrNoLogin)
		}
		client.Disconnect()
	})
}

// linkHeldDevice links a device whose sockets to server hold the server's writes from the from'th on until release
// closes.
func linkHeldDevice(t *testing.T, server *Server, from int, release <-chan struct{}) *whatsmeow.Client {
	return linkDeviceOver(t, server, func(conn net.Conn) net.Conn {
		return &heldConn{Conn: conn, from: from, release: release}
	})
}

// linkDeviceOver links a device whose every socket to server is wrap of the server's side of a pipe.
func linkDeviceOver(t *testing.T, server *Server, wrap func(net.Conn) net.Conn) *whatsmeow.Client {
	dial := func(context.Context, string, string) (net.Conn, error) {
		client, served := makePipe()
		server.network.pending <- wrap(served)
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
