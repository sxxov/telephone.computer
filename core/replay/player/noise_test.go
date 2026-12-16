package player

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"

	"github.com/coder/websocket"
	"go.mau.fi/whatsmeow/socket"
	waLog "go.mau.fi/whatsmeow/util/log"
)

// whatsmeow's socket hands each frame it reads to its Frames channel, whose one reader stops as the client
// disconnects. A frame still in flight then is dropped, and the socket's read pump goes on to the closed connection and
// ends, so a server may send its frames in any order around a disconnect. Upstream fixed the blocked send in f1b7985.
func TestAFrameStillInFlightAsItsSocketClosesIsDropped(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := httptest.NewTestServer(t, http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			conn, err := websocket.Accept(writer, request, nil)
			if err != nil {
				t.Error(err)
				return
			}
			defer func() { _ = conn.CloseNow() }() // the client may have closed it first
			// Both frames in one message: once the client has the first, its read pump is past its read and on to handing over
			// the second.
			if err := (&noiseFrameConn{conn: conn, ctx: request.Context()}).write([]byte("first"),
				[]byte("second")); err != nil {
				t.Error(err)
				return
			}
			for err == nil {
				_, _, err = conn.Read(request.Context())
			}
		}))
		// The server's client reaches it at every host, so the socket keeps WhatsApp's URL and Origin.
		frames := socket.NewFrameSocket(waLog.Noop, server.Client())
		if err := frames.Connect(t.Context()); err != nil {
			t.Fatal(err)
		}
		<-frames.Frames
		frames.Close(websocket.StatusNormalClosure)
		synctest.Wait()
		select {
		case <-frames.Frames:
			t.Error("the read pump still held the second frame after its socket closed")
		default:
		}
	})
}

// A frame written to a socket that has closed, as a companion's does between the player finding it and writing to it,
// fails as the login's close, ErrLoginClosed, so a replay serves the line again on the companion's next login.
func TestAFrameWrittenToAClosedSocketFailsAsTheLoginsClose(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		written := make(chan error, 1)
		server := httptest.NewTestServer(t, http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			conn, err := websocket.Accept(writer, request, nil)
			if err != nil {
				t.Error(err)
				return
			}
			if err := conn.CloseNow(); err != nil {
				t.Error(err)
			}
			written <- (&noiseFrameConn{conn: conn, ctx: request.Context()}).write([]byte("a line"))
		}))
		frames := socket.NewFrameSocket(waLog.Noop, server.Client())
		if err := frames.Connect(t.Context()); err != nil {
			t.Fatal(err)
		}
		defer frames.Close(websocket.StatusNormalClosure)
		if err := <-written; !errors.Is(err, ErrLoginClosed) {
			t.Errorf("a write to a closed socket failed with %v; want %v", err, ErrLoginClosed)
		}
	})
}
