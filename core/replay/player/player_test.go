package player

import (
	"bytes"
	"context"
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
	"telephone.computer/shared/harness/sink"
)

// user is the account every case's device is linked to.
const user = "15550000001"

// unread is how many dispatched events a watch holds before its case takes them: more than any case dispatches,
// because a full channel would block whatsmeow's dispatch.
const unread = 1024

// startPlayer starts a player for t that reports to checked, its stores in t's temporary folder.
func startPlayer(t *testing.T, checked *sink.T) *Server {
	server, err := New(Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return server
}

// readRecordedCase returns the lines of the named WhatsApp case.
func readRecordedCase(t *testing.T, name string) []replay.RecordingEntry {
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", name)))
	if err != nil {
		t.Fatal(err)
	}
	return entries
}

// watchDispatched is every event client dispatches, in order, for a case to wait on.
func watchDispatched(client *whatsmeow.Client) <-chan any {
	seen := make(chan any, unread)
	client.AddEventHandler(func(event any) { seen <- event })
	return seen
}

// awaitNext waits for the next event of type E, passing over the others. In a bubble, an event that never comes fails
// the case as a deadlock, at once.
func awaitNext[E any](seen <-chan any) E {
	for {
		if event, ok := (<-seen).(E); ok {
			return event
		}
	}
}

// The player speaks WhatsApp's protocol to whatsmeow's own code. In each case a linked device verifies the player's
// certificate chain under the test root, completes the Noise handshake and logs in, then the case does its part. The
// player reports nothing, though sockets close, unless a client breaks the protocol: then it fails the test it was made
// in, naming what was broken.
func TestALinkedClientRunsWhatsmeowsOwnCodeAgainstThePlayer(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		then     func(t *testing.T, server *Server, client *whatsmeow.Client, seen <-chan any)
		reported []string // what the player's one report holds, or nil when it reports nothing
	}{
		"its media goes up and comes back":           {then: uploadAndDownloadMedia},
		"its history comes from the phone's blob":    {then: serveHistoryFromThePhonesBlob},
		"the phone opens its re-upload request":      {then: openTheReuploadRequest},
		"the phone records the reads":                {then: recordTheReads},
		"its account has no profile picture":         {then: showNoProfilePicture},
		"it reconnects once the network is back":     {then: reconnectOnceTheNetworkIsBack},
		"it gives up a silent socket and reconnects": {then: giveUpASilentSocketAndReconnect},
		"a socket its client drops fails nothing":    {then: dropTheSocket},
		"a socket that breaks the protocol fails the test": {then: breakTheProtocol,
			reported: []string{"broke the protocol", "no WhatsApp connection header"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				checked := &sink.T{TB: t}
				server := startPlayer(t, checked)
				client, err := server.LinkDevice(user)
				if err != nil {
					t.Fatal(err)
				}
				seen := watchDispatched(client)
				if err := client.Connect(); err != nil {
					t.Fatal(err)
				}
				awaitNext[*events.Connected](seen)
				if !client.IsLoggedIn() {
					t.Fatal("the client connected but is not logged in")
				}
				test.then(t, server, client, seen)
				reported := checked.End()
				holds := len(reported) == min(len(test.reported), 1)
				for _, phrase := range test.reported {
					holds = holds && strings.Contains(reported[0], phrase)
				}
				if !holds {
					t.Errorf("the player reported %q; want %q", reported, test.reported)
				}
			})
		})
	}
}

// A client's media goes up to the media host and comes back, and one the host no longer keeps is gone, as WhatsApp
// answers it.
func uploadAndDownloadMedia(t *testing.T, server *Server, client *whatsmeow.Client, _ <-chan any) {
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
	server.ExpireMedia(uploaded.DirectPath)
	if _, err := client.Download(t.Context(), message); !errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410) {
		t.Errorf("downloading an expired file: %v; want it gone", err)
	}
}

// The account's phone keeps a recorded chunk of history on the media host, and whatsmeow downloads and opens it as it
// does WhatsApp's, then deletes it, as it does once it has taken a chunk: the host has it no longer.
func serveHistoryFromThePhonesBlob(t *testing.T, server *Server, client *whatsmeow.Client, _ <-chan any) {
	chunk := readRecordedChunk(t, "pairing-history")
	notice, err := server.KeepMediaHistory(chunk.Data, chunk.Notification)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	got, err := client.DownloadHistorySync(ctx, notice, true)
	if err != nil || !proto.Equal(got, chunk.Data) {
		t.Errorf("downloaded %d conversations, %v; want the %d kept", len(got.GetConversations()), err,
			len(chunk.Data.GetConversations()))
	}
	err = client.DeleteMedia(ctx, whatsmeow.MediaHistory, notice.GetDirectPath(), notice.GetFileEncSHA256(),
		notice.GetEncHandle())
	if err != nil {
		t.Errorf("deleting the blob: %v", err)
	}
	if _, err := client.Download(ctx, notice); !errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith404) {
		t.Errorf("downloading a deleted blob: %v; want it not found", err)
	}
}

// A client's request to re-upload a blob the phone keeps, a server-error receipt sealed under the blob's media key,
// reaches the player, which opens it as the phone does.
func openTheReuploadRequest(t *testing.T, server *Server, client *whatsmeow.Client, _ <-chan any) {
	chunk := readRecordedChunk(t, "pairing-history")
	notice, err := server.KeepMediaHistory(chunk.Data, chunk.Notification)
	if err != nil {
		t.Fatal(err)
	}
	own := client.Store.GetJID().ToNonAD()
	info := &types.MessageInfo{ID: "3EB0AB12CD34EF56", MessageSource: types.MessageSource{Chat: own, IsFromMe: true}}
	if err := client.SendMediaRetryReceipt(t.Context(), info, notice.GetMediaKey()); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	want := []ReceiptRetry{{ID: info.ID, To: own, RMRJID: own, StanzaID: info.ID}}
	if got := server.ListReceiptRetries(); !slices.Equal(got, want) {
		t.Errorf("the player took %+v; want %+v", got, want)
	}
}

// A client's read of two messages, as whatsmeow's MarkRead sends it, reaches the player with both ids, the chat and, in
// a group, whose messages they are; the player records it and answers nothing.
func recordTheReads(t *testing.T, server *Server, client *whatsmeow.Client, _ <-chan any) {
	at := time.Unix(1_700_000_000, 0)
	contact := types.NewJID("15550001111", types.DefaultUserServer)
	group := types.NewJID("120363000000000001", types.GroupServer)
	member := types.NewJID("15550002222", types.DefaultUserServer)
	ctx := t.Context()
	if err := client.MarkRead(ctx, []types.MessageID{"A1", "A2"}, at, contact, contact); err != nil {
		t.Fatal(err)
	}
	if err := client.MarkRead(ctx, []types.MessageID{"B1"}, at, group, member); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	want := []Read{
		{IDs: []types.MessageID{"A1", "A2"}, Chat: contact, At: at},
		{IDs: []types.MessageID{"B1"}, Chat: group, Participant: member, At: at},
	}
	if got := server.ListReads(); !reflect.DeepEqual(got, want) {
		t.Errorf("the player took %+v; want %+v", got, want)
	}
	if got := server.ListReads(); len(got) != 0 {
		t.Errorf("a second listing held %+v; want the reads taken once", got)
	}
}

// The account's profile picture is not set, as WhatsApp answers for an account that set none, which the connector
// takes for no avatar.
func showNoProfilePicture(t *testing.T, _ *Server, client *whatsmeow.Client, _ <-chan any) {
	own := client.Store.GetJID().ToNonAD()
	if _, err := client.GetProfilePictureInfo(t.Context(), own, nil); !errors.Is(err, whatsmeow.ErrProfilePictureNotSet) {
		t.Errorf("asking for the account's profile picture: %v; want it not set", err)
	}
}

// With WhatsApp's side of the network away, the open socket closes and the client says so; once the network is back,
// the client reconnects on its own and logs in again.
func reconnectOnceTheNetworkIsBack(t *testing.T, server *Server, client *whatsmeow.Client, seen <-chan any) {
	server.SetOffline(true)
	awaitNext[*events.Disconnected](seen)
	server.SetOffline(false)
	awaitNext[*events.Connected](seen)
	if !client.IsLoggedIn() {
		t.Error("the client reconnected but is not logged in")
	}
}

// A socket that stays open but goes silent, half-open, fails the client's keepalives one by one; the client gives it up
// only once they have failed for whatsmeow.KeepAliveMaxFailTime, then reconnects and logs in again.
func giveUpASilentSocketAndReconnect(t *testing.T, server *Server, client *whatsmeow.Client, seen <-chan any) {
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
}

// A second socket, no whatsmeow client's, is dropped by its client without a close, as a lost connection drops one,
// while the player waits for its handshake; the player closes it too, as the network goes away, before it has read the
// drop.
func dropTheSocket(t *testing.T, server *Server, _ *whatsmeow.Client, _ <-chan any) {
	conn, _, err := websocket.Dial(t.Context(), socket.URL, &websocket.DialOptions{HTTPClient: server.client})
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.CloseNow(); err != nil {
		t.Fatal(err)
	}
	server.SetOffline(true)
	synctest.Wait()
}

// A second socket, no whatsmeow client's, sends a frame without WhatsApp's connection header.
func breakTheProtocol(t *testing.T, server *Server, _ *whatsmeow.Client, _ <-chan any) {
	ctx := context.Background()
	conn, _, err := websocket.Dial(ctx, socket.URL, &websocket.DialOptions{HTTPClient: server.client})
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(ctx, websocket.MessageBinary, []byte("no header")); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	_ = conn.CloseNow()
}
