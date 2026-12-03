package bridge

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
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
	rows, err := b.readChatRows(t.Context(), dm)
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
		if sends[name], err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9 + i),
			File: &OutboxFile{Kind: event.MsgImage, Staged: name, Name: name, Mime: "image/jpeg"}}); err != nil {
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
		if url := readSendURL(t, s, sends[name]); url != want {
			t.Errorf("the %s send's row names %q; want %q", name, url, want)
		}
	}
}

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

// readSendURL reads the content URI of the file the row of the send rowid names.
func readSendURL(t *testing.T, s *store.Store, rowid int64) string {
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

// A file the user picks is staged in the outbox's media directory under a name the core makes, a fresh one each time,
// so the same file staged for two sends is two files; its bytes come from a stream, never a path. A file larger than
// the outbox stages is refused, and leaves nothing in the directory.
func TestAFileIsStagedUnderANameOfItsOwn(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	c := New(nil, media, nil)
	var names []string
	for range 2 {
		name, err := c.WriteStaged(strings.NewReader(sink.Sentinel))
		if err != nil {
			t.Fatal(err)
		}
		names = append(names, name)
	}
	if names[0] == names[1] || filepath.Base(names[0]) != names[0] {
		t.Errorf("the file was staged as %q; want two names of their own, no path", names)
	}
	for _, name := range names {
		if data, err := os.ReadFile(filepath.Join(media, name)); err != nil || string(data) != sink.Sentinel {
			t.Errorf("%s holds %d bytes, %v; want the file's %d", name, len(data), err, len(sink.Sentinel))
		}
	}
	c.stagedLimit = int64(len(sink.Sentinel)) - 1
	if name, err := c.WriteStaged(strings.NewReader(sink.Sentinel)); !errors.Is(err, errStagedTooLarge) {
		t.Errorf("a file over the limit was staged as %q, %v; want it refused", name, err)
	}
	if left := listStagedFiles(t, media); !slices.Equal(left, slices.Sorted(slices.Values(names))) {
		t.Errorf("the media directory holds %q; want the two staged files alone", left)
	}
}

// A staged file goes with one send: a second send naming a file a send in the outbox holds is refused, so the first
// send's file stays until that send leaves the outbox, and no send uploads a file staged for another.
func TestAStagedFileGoesWithOneSend(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	photos := event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
		MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
	}}}
	n := &world{features: photos, media: media}
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	name, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil {
		t.Fatal(err)
	}
	// The first send waits for its login to connect, holding the file.
	n.offline.Store(true)
	photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
	_, err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9), File: photo})
	if err != nil {
		t.Fatal(err)
	}
	_, err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(10), File: photo})
	if !errors.Is(err, errStagedTwice) {
		t.Errorf("the second send of the file answered %v; want it refused", err)
	}
	if data, err := os.ReadFile(filepath.Join(media, name)); err != nil || !bytes.Equal(data, []byte(sink.Sentinel)) {
		t.Errorf("the first send's file holds %d bytes, %v; want its %d", len(data), err, len(sink.Sentinel))
	}
	if rows, err = b.readChatRows(t.Context(), dm); err != nil || len(rows.parts) != 2 {
		t.Errorf("the chat holds %+v, %v; want the message and the first send alone", rows.parts, err)
	}
}

// errReader is a stream that fails after its first bytes.
type errReader struct{ read bool }

func (r *errReader) Read(p []byte) (int, error) {
	if r.read {
		return 0, io.ErrUnexpectedEOF
	}
	r.read = true
	return copy(p, sink.Sentinel), nil
}

// A file whose stream fails while it is staged is refused, and leaves nothing in the directory.
func TestAFileWhoseStreamFailsIsNotStaged(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	if name, err := New(nil, media, nil).WriteStaged(&errReader{}); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Errorf("the file was staged as %q, %v; want the stream's error", name, err)
	}
	if left := listStagedFiles(t, media); len(left) != 0 {
		t.Errorf("the media directory holds %q; want nothing", left)
	}
}
