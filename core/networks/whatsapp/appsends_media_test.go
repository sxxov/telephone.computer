package whatsapp_test

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/webp"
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

// A photo the user sends is decoded within the phone's memory, as a file a contact sent the user can be: the connector
// reads its header, and decodes no image whose pixels would take more than the phone's budget. A JPEG too large goes
// with no thumbnail, and a PNG or WebP too large to convert to JPEG does not go; a 12-megapixel camera photo goes with
// its thumbnail. A link preview's image the user sends takes the same thumbnail path. Each photo goes over the
// app-sends case's connection, to the account's own chat.
func TestAPhotoIsDecodedWithinThePhonesMemory(t *testing.T) {
	entries := recordedCase(t, "app-sends")
	for name, tc := range map[string]struct {
		mime      string
		file      func(*testing.T) []byte
		sent      bool // whether it goes, which is with a thumbnail if bounded is false
		bounded   bool // whether sending it must allocate at most phoneBudget
		thumbnail bool
	}{
		// Decoding its pixels would take 96 MiB, four times the budget, for a few hundred bytes.
		"a JPEG declaring 8192x8192": {mime: "image/jpeg", file: func(t *testing.T) []byte {
			return declaringJPEG(t, 8192, 8192)
		}, sent: true, bounded: true},
		// 12 megapixels, which as a progressive image take 86 MiB of samples and coefficients.
		"a progressive JPEG declaring 4000x3000": {mime: "image/jpeg", file: func(t *testing.T) []byte {
			return progressive(t, declaringJPEG(t, 4000, 3000))
		}, sent: true, bounded: true},
		"a PNG declaring 8192x8192": {mime: "image/png", file: func(t *testing.T) []byte {
			return declaringPNG(t, 8192, 8192)
		}, bounded: true},
		"a WebP declaring 8192x8192": {mime: "image/webp", file: func(t *testing.T) []byte {
			return declaringWebP(t, 8192, 8192)
		}, bounded: true},
		// A baseline 4:2:0 JPEG, as a phone's camera takes, of 17 MiB decoded.
		"a 12-megapixel camera photo": {mime: "image/jpeg", file: func(t *testing.T) []byte {
			return cameraPhoto(t, 4000, 3000)
		}, sent: true, thumbnail: true},
	} {
		t.Run(name, func(t *testing.T) {
			file := tc.file(t)
			synctest.Test(t, func(t *testing.T) {
				played := linkAppSends(t, entries)
				played.serve(entries[0])
				played.serve(entries[1])
				if err := os.WriteFile(filepath.Join(played.started.media, "photo"), file, 0o600); err != nil {
					t.Fatal(err)
				}
				played.server.AnswerSend(time.Now())
				// Not parallel, so no other test's allocations join the count.
				before := heapAllocated()
				_, err := played.started.matrix.Send(t.Context(), played.chat, bridge.Text{At: time.Now(),
					File: &bridge.File{Kind: event.MsgImage, Staged: "photo", Name: "photo", Mime: tc.mime}})
				synctest.Wait()
				if allocated := heapAllocated() - before; tc.bounded && allocated > phoneBudget {
					t.Errorf("sending the photo allocated %d MiB; want at most the phone's %d MiB", allocated>>20,
						phoneBudget>>20)
				}
				if err != nil {
					t.Fatal(err)
				}
				sent := played.server.Sent()
				if !tc.sent && len(sent) != 0 {
					t.Errorf("the connector sent %+v; want nothing", sent)
				} else if tc.sent && (len(sent) != 1 || sent[0].Message.GetImageMessage() == nil ||
					len(sent[0].Message.GetImageMessage().GetJPEGThumbnail()) > 0 != tc.thumbnail) {
					t.Errorf("the connector sent %+v; want the one photo, with a thumbnail: %t", sent, tc.thumbnail)
				}
			})
		})
	}
}

// progressive is the JPEG declaring, encoded baseline by Go, marked progressive: its frame header SOF2, and its one
// scan the DC coefficients' first, which is all a progressive image's first scan may hold.
func progressive(t *testing.T, declaring []byte) []byte {
	sof, sos := bytes.Index(declaring, []byte{0xff, 0xc0}), bytes.Index(declaring, []byte{0xff, 0xda})
	if sof < 0 || sos < 0 {
		t.Fatal("the encoded JPEG has no baseline frame header or no scan")
	}
	declaring[sof+1] = 0xc2
	// The scan header: its marker (2), length (2), components (1), a selector and tables for each (2 each), then the
	// spectral selection's end.
	declaring[sos+5+2*int(declaring[sos+4])+1] = 0
	return declaring
}

// declaringWebP is a lossy WebP of one pixel whose frame header declares it width by height.
func declaringWebP(t *testing.T, width, height uint16) []byte {
	b, err := webp.EncodeRGB(image.NewRGBA(image.Rect(0, 0, 1, 1)), 80)
	if err != nil {
		t.Fatal(err)
	}
	// RIFF, its size and WEBP (12 bytes), the VP8 chunk's type and size (8), the frame tag (3) and start code (3),
	// then the width and height, 14 bits each, little-endian.
	if string(b[12:16]) != "VP8 " {
		t.Fatalf("the encoded WebP's first chunk is %q; want a lossy frame", b[12:16])
	}
	binary.LittleEndian.PutUint16(b[26:], width)
	binary.LittleEndian.PutUint16(b[28:], height)
	return b
}

// cameraPhoto is a baseline 4:2:0 JPEG of width by height pixels, as a phone's camera takes.
func cameraPhoto(t *testing.T, width, height int) []byte {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewYCbCr(image.Rect(0, 0, width, height), image.YCbCrSubsampleRatio420),
		nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}
