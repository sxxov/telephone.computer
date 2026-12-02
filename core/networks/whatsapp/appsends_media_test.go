package whatsapp_test

import (
	"bytes"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/reflect/protoreflect"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/harness/sink"
)

// stageSentFile returns the file the app sends for a recorded media message, staged in the outbox's media directory dir
// under its name, with the message's caption: of its kind, type, name, pixels and length, and as long as its file, so
// the connector sends what the line records but for the file's bytes, which no recording keeps. A photo is a JPEG of
// its pixels, padded to its length past its end, which a decoder never reads; any other file is sink.Sentinel over and
// over. A message with no media is nil.
func stageSentFile(t *testing.T, dir string, message *waE2E.Message) (*bridge.OutboxFile, string) {
	var file bridge.OutboxFile
	var length uint64
	var caption string
	switch {
	case message.GetImageMessage() != nil:
		m := message.GetImageMessage()
		file = bridge.OutboxFile{Kind: event.MsgImage, Name: "photo.jpg", Mime: m.GetMimetype(), Width: int(m.GetWidth()),
			Height: int(m.GetHeight())}
		length, caption = m.GetFileLength(), m.GetCaption()
	case message.GetVideoMessage() != nil:
		m := message.GetVideoMessage()
		file = bridge.OutboxFile{Kind: event.MsgVideo, Name: "video.mp4", Mime: m.GetMimetype(), Width: int(m.GetWidth()),
			Height: int(m.GetHeight()), Duration: time.Duration(m.GetSeconds()) * time.Second}
		length, caption = m.GetFileLength(), m.GetCaption()
	case message.GetDocumentMessage() != nil:
		m := message.GetDocumentMessage()
		file = bridge.OutboxFile{Kind: event.MsgFile, Name: m.GetFileName(), Mime: m.GetMimetype()}
		length, caption = m.GetFileLength(), m.GetCaption()
	case message.GetAudioMessage() != nil:
		m := message.GetAudioMessage()
		file = bridge.OutboxFile{Kind: event.MsgAudio, Name: "audio.ogg", Mime: m.GetMimetype(),
			Duration: time.Duration(m.GetSeconds()) * time.Second, Voice: m.GetPTT()}
		length = m.GetFileLength()
	default:
		return nil, ""
	}
	var data bytes.Buffer
	if file.Kind == event.MsgImage {
		if err := jpeg.Encode(&data, image.NewGray(image.Rect(0, 0, file.Width, file.Height)), nil); err != nil {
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
	file.Staged = file.Name
	if err := os.WriteFile(filepath.Join(dir, file.Staged), data.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return &file, caption
}

// uploadFields are a media message's fields that its upload draws, or its file's bytes make, which no recording keeps:
// where WhatsApp keeps the file, the key that encrypts it, the hashes of its bytes, and its thumbnail.
var uploadFields = []protoreflect.Name{"URL", "directPath", "mediaKey", "mediaKeyTimestamp", "fileSHA256",
	"fileEncSHA256", "JPEGThumbnail"}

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
