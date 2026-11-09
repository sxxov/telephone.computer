package whatsapptest

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/shared/logtest"
)

// user is the account every case's device is linked to.
const user = "15550000001"

// unread is how many dispatched events a case's channel holds before the case reads them: more than any case
// dispatches, because a full channel would block whatsmeow's dispatch.
const unread = 1024

// dispatched is every event client dispatches, in order, for a case to wait on.
func dispatched(client *whatsmeow.Client) <-chan any {
	seen := make(chan any, unread)
	client.AddEventHandler(func(event any) { seen <- event })
	return seen
}

// next waits for the next event of type E, passing over the others. In a bubble, an event that never comes fails the
// case as a deadlock, at once.
func next[E any](seen <-chan any) E {
	for {
		if event, ok := (<-seen).(E); ok {
			return event
		}
	}
}

// The fake speaks WhatsApp's protocol to whatsmeow's own code: a linked device verifies the fake's certificate chain
// under the test root, completes the Noise handshake, and logs in; its media goes up to the media host and comes
// back, and one the host no longer keeps is gone, as WhatsApp answers it.
func TestALinkedClientLogsInAndItsMediaGoesUpAndComesBack(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := New(t)
		client := server.Linked(user)
		seen := dispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		next[*events.Connected](seen)
		if !client.IsLoggedIn() {
			t.Fatal("the client connected but is not logged in")
		}
		photo := []byte("a photo's bytes")
		uploaded, err := client.Upload(t.Context(), photo, whatsmeow.MediaImage)
		if err != nil {
			t.Fatal(err)
		}
		message := &waE2E.ImageMessage{DirectPath: proto.String(uploaded.DirectPath), MediaKey: uploaded.MediaKey,
			FileEncSHA256: uploaded.FileEncSHA256, FileSHA256: uploaded.FileSHA256, FileLength: proto.Uint64(uploaded.FileLength)}
		if got, err := client.Download(t.Context(), message); err != nil || !slices.Equal(got, photo) {
			t.Errorf("downloaded %q, %v; want what was uploaded", got, err)
		}
		server.Expire(uploaded.DirectPath)
		if _, err := client.Download(t.Context(), message); !errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410) {
			t.Errorf("downloading an expired file: %v; want it gone", err)
		}
	})
}

// With WhatsApp's side of the network away, the open socket closes and the client says so; once the network is
// back, the client reconnects on its own and logs in again.
func TestAClientReconnectsOnceTheNetworkIsBack(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := New(t)
		client := server.Linked(user)
		seen := dispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		next[*events.Connected](seen)
		server.SetOffline(true)
		next[*events.Disconnected](seen)
		server.SetOffline(false)
		next[*events.Connected](seen)
		if !client.IsLoggedIn() {
			t.Error("the client reconnected but is not logged in")
		}
	})
}

// A socket that stays open but goes silent, half-open, fails the client's keepalives one by one; the client gives
// it up only once they have failed for whatsmeow.KeepAliveMaxFailTime, then reconnects and logs in again.
func TestAClientGivesUpASilentSocketAndReconnects(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := New(t)
		client := server.Linked(user)
		seen := dispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		next[*events.Connected](seen)
		server.Silence()
		silent := time.Now()
		var timeouts int
		for connected := false; !connected; {
			switch event := (<-seen).(type) {
			case *events.KeepAliveTimeout:
				timeouts = event.ErrorCount
			case *events.Connected:
				connected = true
			}
		}
		if waited := time.Since(silent); timeouts < 2 || waited < whatsmeow.KeepAliveMaxFailTime {
			t.Errorf("the client gave the silent socket up after %d failed keepalives and %s; want it to wait %s",
				timeouts, waited, whatsmeow.KeepAliveMaxFailTime)
		}
		if !client.IsLoggedIn() {
			t.Error("the client reconnected but is not logged in")
		}
	})
}

// A client that breaks the protocol fails the test the fake was made in, naming what it broke; a socket that closes
// fails nothing.
func TestAClientThatBreaksTheProtocolFailsTheTest(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &logtest.T{TB: t}
		server := New(checked)
		ctx := context.Background()
		conn, _, err := websocket.Dial(ctx, socket.URL, &websocket.DialOptions{HTTPClient: server.http.Client()})
		if err != nil {
			t.Fatal(err)
		}
		if err := conn.Write(ctx, websocket.MessageBinary, []byte("no header")); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		_ = conn.CloseNow()
		reported := checked.End()
		if len(reported) != 1 || !strings.Contains(reported[0], "broke the protocol") ||
			!strings.Contains(reported[0], "no WhatsApp connection header") {
			t.Errorf("reported %q; want the missing header", reported)
		}
	})
}
