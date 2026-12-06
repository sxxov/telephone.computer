package chat

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
)

// An attachment that names no kind fails before anything is read.
func TestAnAttachmentOfNoKindFails(t *testing.T) {
	t.Parallel()
	c, _ := openService(t, app.Host{}, nil)
	got, err := c.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{ChatKey: "chat", Path: "nowhere"})
	if !errors.Is(err, errNoKind) || got != nil {
		t.Errorf("SendAttachment = %v, %v; want %v", got, err, errNoKind)
	}
}

// openBridgedService returns the chat service over a core.sqlite seedSendable has written and a started bridge of its
// own, whose network holds no account and so bridgev2 no portal of any chat, with the outbox's media directory.
func openBridgedService(t *testing.T) (*Service, sendable, string) {
	_, s := openService(t, app.Host{}, nil)
	rows := seedSendable(t, s)
	media := t.TempDir()
	log := logging.New(io.Discard)
	matrix := bridge.New(s, media, log)
	built, err := bridge.Build(network.Database.Open(t), matrix, &network.Connector{ID: "testnet"}, bridge.BuildConfig(),
		log)
	if err != nil {
		t.Fatal(err)
	}
	br, err := network.Start(t.Context(), built, bridge.Stop, bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(br.Stop)
	return New(app.Host{}.Serve(), func() (*store.Store, error) { return s, nil },
		func() (*bridge.Connector, error) { return matrix, nil }, func() map[string]string { return nil },
		log), rows, media
}

// A file larger than the outbox stages is refused as too large, stays where the app wrote it, and leaves nothing in
// the outbox's media directory.
func TestAFileLargerThanTheOutboxStagesIsRefusedAndStays(t *testing.T) {
	t.Parallel()
	c, rows, media := openBridgedService(t)
	path := filepath.Join(t.TempDir(), "video.mp4")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	// Sparse, so the app's file costs no disk; the outbox's copy still writes the limit before it refuses the file.
	if err := errors.Join(file.Truncate(bridge.StagedLimit+1), file.Close()); err != nil {
		t.Fatal(err)
	}
	got, err := c.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{ChatKey: rows.chat, Path: path,
		Kind: corev1.AttachmentKind_ATTACHMENT_KIND_VIDEO, MimeType: "video/mp4", FileName: "video.mp4"})
	if err != nil || got.GetRefused().GetReason() != corev1.SendRefusal_SEND_REFUSAL_TOO_LARGE {
		t.Errorf("SendAttachment = %v, %v; want refused as too large", got, err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("the app's file: %v; want it where the app wrote it", err)
	}
	if staged, err := os.ReadDir(media); err != nil || len(staged) > 0 {
		t.Errorf("the media directory holds %v, %v; want nothing", staged, err)
	}
}

// An attachment bridgev2 takes no action on, as for a chat it holds no portal of, is answered queued, since its row is
// written and stays pending, and its file stays where the app wrote it: the outbox let its staged copy go, so the
// app's file is the one left to send it again.
func TestAnAttachmentBridgev2DoesNotTakeStaysWhereTheAppWroteIt(t *testing.T) {
	t.Parallel()
	c, rows, _ := openBridgedService(t)
	path := filepath.Join(t.TempDir(), "notes.txt")
	if err := os.WriteFile(path, []byte("notes"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := c.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{ChatKey: rows.chat, Path: path,
		Kind: corev1.AttachmentKind_ATTACHMENT_KIND_FILE, MimeType: "text/plain", FileName: "notes.txt"})
	if err != nil || got.GetQueued().GetKey() == "" {
		t.Errorf("SendAttachment = %v, %v; want queued, as its row is written", got, err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("the app's file: %v; want it where the app wrote it", err)
	}
}

// A photo's size is what its header declares, read without decoding a pixel, so a header declaring more pixels than a
// phone holds reads as cheaply; a header of no format the core reads has no size.
func TestAPhotosSizeIsWhatItsHeaderDeclares(t *testing.T) {
	t.Parallel()
	var jpg, pic bytes.Buffer
	if err := errors.Join(jpeg.Encode(&jpg, image.NewGray(image.Rect(0, 0, 640, 480)), nil),
		png.Encode(&pic, image.NewGray(image.Rect(0, 0, 3, 2)))); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		file          []byte
		width, height int
	}{
		"a JPEG":          {file: jpg.Bytes(), width: 640, height: 480},
		"a PNG":           {file: pic.Bytes(), width: 3, height: 2},
		"no image at all": {file: []byte("not an image")},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if width, height := readImageSize(bytes.NewReader(tc.file)); width != tc.width || height != tc.height {
				t.Errorf("readImageSize = %dx%d; want %dx%d", width, height, tc.width, tc.height)
			}
		})
	}
}

// A kind of file the chat's source does not state it takes is refused with nothing written: no row, and no copy staged.
func TestAFileOfAKindTheChatDoesNotTakeIsRefusedAndWritesNothing(t *testing.T) {
	t.Parallel()
	c, rows, media := openBridgedService(t)
	path := filepath.Join(t.TempDir(), "notes.txt")
	if err := os.WriteFile(path, []byte("notes"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []corev1.AttachmentKind{corev1.AttachmentKind_ATTACHMENT_KIND_FILE,
		corev1.AttachmentKind_ATTACHMENT_KIND_VOICE} {
		got, err := c.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{ChatKey: rows.elsewhere, Path: path,
			Kind: kind, MimeType: "text/plain", FileName: "notes.txt"})
		if got.GetRefused().GetReason() != corev1.SendRefusal_SEND_REFUSAL_KIND_NOT_ALLOWED || err != nil {
			t.Errorf("%v: SendAttachment = %v, %v; want refused as a kind not allowed", kind, got, err)
		}
	}
	staged, err := os.ReadDir(media)
	if err != nil || len(staged) != 0 {
		t.Errorf("the media directory holds %v (%v), want nothing staged", staged, err)
	}
	if held := len(app.ReadTimeline(t, c, rows.elsewhere)); held != 1 {
		t.Errorf("the chat holds %d rows, want the 1 it was seeded with", held)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("the app's file: %v; want it where the app wrote it", err)
	}
}
