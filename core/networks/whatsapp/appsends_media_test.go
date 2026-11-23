package whatsapp_test

import (
	"bytes"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/reflect/protoreflect"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/logtest"
)

// sentFile is the file the app sends for a recorded media message, staged in the outbox's media directory dir under
// its name, with the message's caption: of
// its kind, type, name, pixels and length, and as long as its file, so the connector sends what the line records but
// for the file's bytes, which no recording keeps. A photo is a JPEG of its pixels, padded to its length past its end,
// which a decoder never reads; any other file is logtest.Sentinel over and over. A message with no media is nil.
func sentFile(t *testing.T, dir string, message *waE2E.Message) (*bridge.File, string) {
	var file bridge.File
	var length uint64
	var caption string
	switch {
	case message.GetImageMessage() != nil:
		m := message.GetImageMessage()
		file = bridge.File{Kind: event.MsgImage, Name: "photo.jpg", Mime: m.GetMimetype(), Width: int(m.GetWidth()),
			Height: int(m.GetHeight())}
		length, caption = m.GetFileLength(), m.GetCaption()
	case message.GetVideoMessage() != nil:
		m := message.GetVideoMessage()
		file = bridge.File{Kind: event.MsgVideo, Name: "video.mp4", Mime: m.GetMimetype(), Width: int(m.GetWidth()),
			Height: int(m.GetHeight()), Duration: time.Duration(m.GetSeconds()) * time.Second}
		length, caption = m.GetFileLength(), m.GetCaption()
	case message.GetDocumentMessage() != nil:
		m := message.GetDocumentMessage()
		file = bridge.File{Kind: event.MsgFile, Name: m.GetFileName(), Mime: m.GetMimetype()}
		length, caption = m.GetFileLength(), m.GetCaption()
	case message.GetAudioMessage() != nil:
		m := message.GetAudioMessage()
		file = bridge.File{Kind: event.MsgAudio, Name: "audio.ogg", Mime: m.GetMimetype(),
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
		data.WriteString(logtest.Sentinel)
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

// A photo the user sends goes with no thumbnail, within the phone's memory, when its header declares a size no phone
// could decode, as a file a contact sent the user can: the connector reads the header before it decodes the pixels.
// A link preview's image the user sends takes the same thumbnail path. The photo goes over the app-sends case's
// connection, to the account's own chat.
func TestAPhotosThumbnailTakesBoundedMemory(t *testing.T) {
	entries := recordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		played := linkAppSends(t, entries)
		played.serve(entries[0])
		played.serve(entries[1])
		path := filepath.Join(played.started.media, "photo.jpg")
		// Decoding its pixels would take 96 MiB, four times the budget, for a few hundred bytes.
		if err := os.WriteFile(path, declaringJPEG(t, 8192, 8192), 0o600); err != nil {
			t.Fatal(err)
		}
		played.server.AnswerSend(time.Now())
		// Not parallel, so no other test's allocations join the count.
		before := heapAllocated()
		_, err := played.started.matrix.Send(t.Context(), played.chat, bridge.Text{At: time.Now(), File: &bridge.File{
			Kind: event.MsgImage, Staged: "photo.jpg", Name: "photo.jpg", Mime: "image/jpeg", Width: 8192, Height: 8192}})
		synctest.Wait()
		if allocated := heapAllocated() - before; allocated > phoneBudget {
			t.Errorf("sending the photo allocated %d MiB; want at most the phone's %d MiB", allocated>>20,
				phoneBudget>>20)
		}
		if err != nil {
			t.Fatal(err)
		}
		sent := played.server.Sent()
		if len(sent) != 1 || sent[0].Message.GetImageMessage() == nil ||
			len(sent[0].Message.GetImageMessage().GetJPEGThumbnail()) != 0 {
			t.Errorf("the connector sent %+v; want the one photo, with no thumbnail", sent)
		}
	})
}
