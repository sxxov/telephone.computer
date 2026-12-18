package appsends_test

import (
	"bytes"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/harness/sink"
)

// writeSentFile writes the file the app sends for a recorded media message into the data directory dir, and returns
// the request that sends it, but for its chat and what it replies to: of the message's kind, type, name and caption,
// and as long as its file, so the connector sends what the line records but for the file's bytes, which no recording
// keeps. A photo is a JPEG of its pixels, padded to its length past its end, which a decoder never reads, so the core
// reads the recorded size from its header; any other file is sink.Sentinel over and over. A message with no media is
// nil.
func writeSentFile(t *testing.T, dir string, message *waE2E.Message) *corev1.SendAttachmentRequest {
	var file corev1.SendAttachmentRequest
	var length uint64
	var width, height int
	switch {
	case message.GetImageMessage() != nil:
		m := message.GetImageMessage()
		file = corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE, FileName: "photo.jpg",
			MimeType: m.GetMimetype(), Caption: m.GetCaption()}
		length, width, height = m.GetFileLength(), int(m.GetWidth()), int(m.GetHeight())
	case message.GetVideoMessage() != nil:
		m := message.GetVideoMessage()
		file = corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_VIDEO, FileName: "video.mp4",
			MimeType: m.GetMimetype(), Caption: m.GetCaption()}
		length = m.GetFileLength()
	case message.GetDocumentMessage() != nil:
		m := message.GetDocumentMessage()
		file = corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_FILE, FileName: m.GetFileName(),
			MimeType: m.GetMimetype(), Caption: m.GetCaption()}
		length = m.GetFileLength()
	case message.GetAudioMessage() != nil:
		m := message.GetAudioMessage()
		file = corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_AUDIO, FileName: "audio.ogg",
			MimeType: m.GetMimetype()}
		if m.GetPTT() {
			file.Kind = corev1.AttachmentKind_ATTACHMENT_KIND_VOICE
		}
		length = m.GetFileLength()
	default:
		return nil
	}
	var data bytes.Buffer
	if file.Kind == corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE {
		if err := jpeg.Encode(&data, image.NewGray(image.Rect(0, 0, width, height)), nil); err != nil {
			t.Fatal(err)
		}
	}
	for uint64(data.Len()) < length {
		data.WriteString(sink.Sentinel)
	}
	if uint64(data.Len()) < length || length == 0 {
		t.Fatalf("the recorded %s's file is %d bytes, which a file of its kind cannot be", file.Kind, length)
	}
	data.Truncate(int(length))
	file.Path = filepath.Join(dir, file.FileName)
	if err := os.WriteFile(file.Path, data.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return &file
}

// uploadFields are a media message's fields that its upload draws, or its file's bytes make, which no recording keeps:
// where WhatsApp keeps the file, the key that encrypts it, the hashes of its bytes, a video's streaming sidecar (the
// MACs of its encrypted chunks), and its thumbnail.
var uploadFields = []protoreflect.Name{"URL", "directPath", "mediaKey", "mediaKeyTimestamp", "fileSHA256",
	"fileEncSHA256", "streamingSidecar", "JPEGThumbnail"}

// clearUpload clears the uploadFields of message's media, and reports whether it had a thumbnail.
func clearUpload(message *waE2E.Message) (thumbnail bool) {
	message.ProtoReflect().Range(func(field protoreflect.FieldDescriptor, value protoreflect.Value) bool {
		if field.Kind() != protoreflect.MessageKind || field.IsList() || field.IsMap() {
			return true
		}
		media := value.Message()
		for _, name := range uploadFields {
			if f := media.Descriptor().Fields().ByName(name); f != nil {
				thumbnail = thumbnail || name == "JPEGThumbnail" && len(media.Get(f).Bytes()) > 0
				media.Clear(f)
			}
		}
		return true
	})
	return thumbnail
}

// sendHeldPhoto sends a photo to the case's chat whose upload the fake holds, and returns once the upload has begun,
// with the photo's key and the release of its upload, which a case may call more than once and which runs as the case
// ends.
func sendHeldPhoto(t *testing.T, a *appSends) (photo string, release func()) {
	started, releaseUpload := a.server.HoldNextMediaUpload()
	release = sync.OnceFunc(releaseUpload)
	t.Cleanup(release)
	file := writeSentFile(t, a.dir, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
		Mimetype: proto.String("image/jpeg"), Width: proto.Uint32(8), Height: proto.Uint32(8), FileLength: proto.Uint64(512),
	}})
	file.ChatKey = a.chat
	res, err := a.core.Services.Chat.SendAttachment(t.Context(), file)
	if err != nil || res.GetQueued() == nil {
		t.Fatalf("the photo was not queued: %v", err)
	}
	synctest.Wait()
	select {
	case <-started:
	default:
		t.Fatal("the photo did not reach the upload server")
	}
	return res.GetQueued().GetKey(), release
}
