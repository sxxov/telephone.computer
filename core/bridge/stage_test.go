package bridge

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"maunium.net/go/mautrix/event"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
)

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
	c.stageLimit = int64(len(sink.Sentinel)) - 1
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
	rows, err := b.read(t.Context(), dm)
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
	if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9), File: photo}); err != nil {
		t.Fatal(err)
	}
	if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(10), File: photo}); !errors.Is(err,
		errStagedTwice) {
		t.Errorf("the second send of the file answered %v; want it refused", err)
	}
	if data, err := os.ReadFile(filepath.Join(media, name)); err != nil || !bytes.Equal(data, []byte(sink.Sentinel)) {
		t.Errorf("the first send's file holds %d bytes, %v; want its %d", len(data), err, len(sink.Sentinel))
	}
	if rows, err = b.read(t.Context(), dm); err != nil || len(rows.parts) != 2 {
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
