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

// A file larger than the outbox stages is refused as too large, stays where the app wrote it, and leaves nothing in
// the outbox's media directory.
func TestAFileLargerThanTheOutboxStagesIsRefusedAndStays(t *testing.T) {
	t.Parallel()
	_, s := openService(t, app.Host{}, nil)
	rows := seedSendable(t, s)
	media := t.TempDir()
	c := New(app.Host{}.Serve(), func() (*store.Store, error) { return s, nil },
		func() (*bridge.Connector, error) { return bridge.New(s, media, logging.New(io.Discard)), nil },
		func() map[string]string { return nil }, logging.New(io.Discard))
	path := filepath.Join(t.TempDir(), "video.mp4")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	// Sparse, so the test writes none of its bytes; the outbox's limit is 100 MiB.
	if err := errors.Join(file.Truncate(100<<20+1), file.Close()); err != nil {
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
