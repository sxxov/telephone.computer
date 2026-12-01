package bridge

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

// A restart lets go the staged file of each send it lets go: of one whose dispatch had begun when the process died,
// whose row then names no file, and any file no send names, such as one staged for a send the process died before
// writing. A send waiting for its login to connect keeps its file and its row's URL, and goes with them once it does.
func TestARestartLetsGoTheFilesOfTheSendsItLetsGo(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	media := filepath.Join(dir, "sending")
	if err := os.Mkdir(media, 0o700); err != nil {
		t.Fatal(err)
	}
	open := func() (*store.Store, *bridged, *world) {
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		n := &world{media: media, features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
			MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported}}}}}
		n.send = func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}
		b, err := start(t.Context(), s, upstream, n)
		if err != nil {
			t.Fatal(err)
		}
		return s, b, n
	}
	s, b, n := open()
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.read(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	n.offline.Store(true)
	sends := map[string]int64{}
	for i, name := range []string{"waits.jpg", "interrupted.jpg", "stray.jpg"} {
		if err := os.WriteFile(filepath.Join(media, name), []byte(sink.Sentinel), 0o600); err != nil {
			t.Fatal(err)
		}
		if name == "stray.jpg" {
			continue // staged, and the process died before its send was written
		}
		if sends[name], err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9 + i), File: &OutboxFile{
			Kind: event.MsgImage, Staged: name, Name: name, Mime: "image/jpeg"}}); err != nil {
			t.Fatal(err)
		}
	}
	// The process dies as the second send's dispatch begins.
	pending, waiting := store.ReadOutboxStatuses()
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		return q.ResumeSend(t.Context(), coredb.ResumeSendParams{Pending: pending, Rowid: sends["interrupted.jpg"],
			Waiting: waiting})
	}); err != nil {
		t.Fatal(err)
	}
	b.bridge.Stop()
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	s, b, _ = open()
	t.Cleanup(func() {
		b.bridge.Stop()
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	if left := listStagedFiles(t, media); !slices.Equal(left, []string{"waits.jpg"}) {
		t.Errorf("the media directory holds %q; want the waiting send's file alone", left)
	}
	for name, want := range map[string]string{"waits.jpg": string(formatFileURI("waits.jpg")), "interrupted.jpg": ""} {
		if url := sendURL(t, s, sends[name]); url != want {
			t.Errorf("the %s send's row names %q; want %q", name, url, want)
		}
	}
}

// listStagedFiles lists the names of the files in the media directory media.
func listStagedFiles(t *testing.T, media string) []string {
	entries, err := os.ReadDir(media)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names
}

// sendURL is the content URI of the file the row of the send rowid names.
func sendURL(t *testing.T, s *store.Store, rowid int64) string {
	var media string
	if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
		media, err = q.SendMedia(t.Context(), rowid)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	var content event.MessageEventContent
	if err := json.Unmarshal([]byte(media), &content); err != nil {
		t.Fatal(err)
	}
	return string(content.URL)
}
