package player

import (
	"net"
	"testing"
	"testing/synctest"
)

// A connection takes each side's write at once, as a socket's buffers do: a client writing its close as it leaves while
// the player writes an answer must not each wait on the other's read.
func TestBothSidesOfAConnectionWriteAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		network := &pipeNetwork{pending: make(chan net.Conn, 1), closed: make(chan struct{})}
		client, err := network.dial(t.Context(), "tcp", "")
		if err != nil {
			t.Fatal(err)
		}
		server := <-network.pending
		defer func() {
			if err := client.Close(); err != nil {
				t.Error(err)
			}
			if err := server.Close(); err != nil {
				t.Error(err)
			}
		}()
		written := make(chan error, 2)
		for _, conn := range []net.Conn{client, server} {
			go func() {
				_, err := conn.Write([]byte("frame"))
				written <- err
			}()
		}
		synctest.Wait()
		for range 2 {
			select {
			case err := <-written:
				if err != nil {
					t.Error(err)
				}
			default:
				t.Fatal("a write waited for its peer to read")
			}
		}
	})
}
