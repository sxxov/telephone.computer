package whatsapp_test

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/jpeg"
	"image/png"
	"runtime/metrics"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/event"
)

// phoneBudget is the least memory the core runs in on a phone: the iOS notification extension's limit, about 24 MB.
const phoneBudget = 24 << 20

// encodePNG returns a PNG of width by height pixels.
func encodePNG(t *testing.T, width, height int) []byte {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// buildDeclaringPNG returns a PNG of one pixel whose header declares it width by height, as a contact's hostile
// thumbnail can.
func buildDeclaringPNG(t *testing.T, width, height uint32) []byte {
	b := encodePNG(t, 1, 1)
	// The signature (8 bytes), then IHDR: its length (4), type (4), width (4) and height (4), ..., and its CRC at 29.
	binary.BigEndian.PutUint32(b[16:], width)
	binary.BigEndian.PutUint32(b[20:], height)
	binary.BigEndian.PutUint32(b[29:], crc32.ChecksumIEEE(b[12:29]))
	return b
}

// measureHeap measures the bytes the process has allocated on the heap so far.
func measureHeap() uint64 {
	sample := []metrics.Sample{{Name: "/gc/heap/allocs:bytes"}}
	metrics.Read(sample)
	return sample[0].Value.Uint64()
}

// buildDeclaringJPEG returns a JPEG of one pixel whose frame header declares it width by height.
func buildDeclaringJPEG(t *testing.T, width, height uint16) []byte {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, 1, 1)), nil); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	// The baseline frame header (SOF0): its marker (2 bytes), length (2), precision (1), height (2) and width (2).
	sof := bytes.Index(b, []byte{0xff, 0xc0})
	if sof < 0 {
		t.Fatal("the encoded JPEG has no baseline frame header")
	}
	binary.BigEndian.PutUint16(b[sof+5:], height)
	binary.BigEndian.PutUint16(b[sof+7:], width)
	return b
}

// A contact's link preview whose thumbnail has no size fields converts with its thumbnail's size, read from the
// thumbnail's header, and within the phone's memory however large a size that header declares. Each case is the
// phone-sends case's recorded reply, given a link preview with that thumbnail.
func TestALinkPreviewsThumbnailSizeTakesBoundedMemory(t *testing.T) {
	recorded := findRecordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	for name, tc := range map[string]struct {
		thumbnail     []byte
		width, height event.IntOrString
	}{
		"a thumbnail": {thumbnail: encodePNG(t, 2, 1), width: 2, height: 1},
		// Decoding its pixels would take 256 MiB, ten times the budget, for 75 bytes.
		"a PNG declaring 8192x8192": {thumbnail: buildDeclaringPNG(t, 8192, 8192), width: 8192, height: 8192},
		// Decoding its pixels would take 96 MiB.
		"a JPEG declaring 8192x8192": {thumbnail: buildDeclaringJPEG(t, 8192, 8192), width: 8192, height: 8192},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				msg := proto.Clone(recorded.Message).(*waE2E.Message)
				text := msg.GetExtendedTextMessage()
				text.MatchedText = proto.String("https://example.com/")
				text.Title = proto.String("Example")
				text.JPEGThumbnail = tc.thumbnail
				withPreview := *recorded
				withPreview.Message = msg
				r := convertReply(t, &withPreview, quoted, "")
				// Not parallel, so no other test's allocations join the count.
				before := measureHeap()
				converted := r.convert(t).Parts
				if allocated := measureHeap() - before; allocated > phoneBudget {
					t.Errorf("converting the preview allocated %d MiB; want at most the phone's %d MiB",
						allocated>>20, phoneBudget>>20)
				}
				if len(converted) != 1 || len(converted[0].Content.BeeperLinkPreviews) != 1 {
					t.Fatalf("converted %+v; want one part with one preview", converted)
				}
				preview := converted[0].Content.BeeperLinkPreviews[0]
				if preview.ImageWidth != tc.width || preview.ImageHeight != tc.height {
					t.Errorf("the preview's thumbnail is %vx%v; want %vx%v, as its header declares", preview.ImageWidth,
						preview.ImageHeight, tc.width, tc.height)
				}
			})
		})
	}
}
