package appsends_test

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/webp"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/budget"
	"telephone.computer/core/harness/phone"
)

// photo is a file the user sends as a photo, of the type mime, which file makes, and what sending it does.
type photo struct {
	mime      string
	file      func(*testing.T) []byte
	sent      bool // whether it goes, which is with a thumbnail if bounded is false
	bounded   bool // whether sending it must allocate at most budget.Phone
	thumbnail bool
}

// photos are files a contact can make, each a few hundred bytes whose header declares more pixels than a phone can
// decode, and a camera photo, which a phone can.
var photos = map[string]photo{
	// Decoding its pixels would take 96 MiB, four times the budget.
	"a JPEG declaring 8192x8192": {mime: "image/jpeg", file: func(t *testing.T) []byte {
		return budget.BuildDeclaringJPEG(t, 8192, 8192)
	}, sent: true, bounded: true},
	// 12 megapixels, which as a progressive image take 86 MiB of samples and coefficients.
	"a progressive JPEG declaring 4000x3000": {mime: "image/jpeg", file: func(t *testing.T) []byte {
		return markProgressive(t, budget.BuildDeclaringJPEG(t, 4000, 3000))
	}, sent: true, bounded: true},
	// The same, its frame hidden from a reader that takes extraneous data for a segment, behind a grey frame.
	"a progressive JPEG behind extraneous data": {mime: "image/jpeg", file: func(t *testing.T) []byte {
		return hideFrame(t, markProgressive(t, budget.BuildDeclaringJPEG(t, 4000, 3000)))
	}, sent: true, bounded: true},
	"a PNG declaring 8192x8192": {mime: "image/png", file: func(t *testing.T) []byte {
		return budget.BuildDeclaringPNG(t, 8192, 8192)
	}, bounded: true},
	// Its pixels' bytes overflow 64 bits once counted twice, as an interlaced image's are.
	"an interlaced 16-bit PNG declaring 2147483647x536870912": {mime: "image/png", file: buildOverflowingPNG,
		bounded: true},
	"a WebP declaring 8192x8192": {mime: "image/webp", file: func(t *testing.T) []byte {
		return buildDeclaringWebP(t, 8192, 8192)
	}, bounded: true},
	// A whole lossless image of 3000x3000, every pixel one colour, whose extended header gives no colour model.
	"a lossless WebP of 3000x3000 in an extended file": {mime: "image/webp", file: func(t *testing.T) []byte {
		return buildExtendedLosslessWebP(3000, 3000)
	}, bounded: true},
	// 204x204 pixels, whose Huffman trees take about 200 MiB: 2599 groups of the largest trees, in about 440 KB.
	"a lossless WebP of the most Huffman trees": {mime: "image/webp", file: func(*testing.T) []byte {
		return wrapLosslessBomb()
	}, bounded: true},
	// The same trees, as the compressed alpha of a lossy image.
	"a WebP whose compressed alpha holds the most Huffman trees": {mime: "image/webp", file: buildAlphaBomb,
		bounded: true},
	// A baseline 4:2:0 JPEG, as a phone's camera takes, of 17 MiB decoded.
	"a 12-megapixel camera photo": {mime: "image/jpeg", file: func(t *testing.T) []byte {
		return encodeCameraPhoto(t, 4000, 3000)
	}, sent: true, thumbnail: true},
}

// A photo the user sends is decoded within the phone's memory, as a file a contact sent the user can be: the core reads
// its size from its header alone, and the connector decodes no image whose pixels would take more than the phone's
// budget. A JPEG too large goes with no thumbnail, and a PNG or WebP too large to convert to JPEG does not go; a
// 12-megapixel camera photo goes with its thumbnail. A link preview's image the user sends takes the same thumbnail
// path. Each photo goes through SendAttachment over the app-sends case's connection, to the account's own chat.
func TestAPhotoIsDecodedWithinThePhonesMemory(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	for name, tc := range photos {
		t.Run(name, func(t *testing.T) {
			file := tc.file(t)
			synctest.Test(t, func(t *testing.T) {
				played := startAppSends(t, entries)
				played.serve(entries[0])
				played.serve(entries[1])
				path := filepath.Join(played.dir, "photo")
				if err := os.WriteFile(path, file, 0o600); err != nil {
					t.Fatal(err)
				}
				played.server.AnswerSend(time.Now())
				// Not parallel, so no other test's allocations join the count.
				before := budget.MeasureHeap()
				sent, err := played.core.Services.Chat.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{
					ChatKey: played.chat, Kind: corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE, Path: path,
					MimeType: tc.mime, FileName: "photo"})
				synctest.Wait()
				if allocated := budget.MeasureHeap() - before; tc.bounded && allocated > budget.Phone {
					t.Errorf("sending the photo allocated %d MiB; want at most the phone's %d MiB", allocated>>20,
						budget.Phone>>20)
				}
				if err != nil || sent.GetQueued() == nil {
					t.Fatalf("SendAttachment = %v, %v; want it queued", sent, err)
				}
				opened := played.server.ListSends()
				if !tc.sent && len(opened) != 0 {
					t.Errorf("the connector sent %+v; want nothing", opened)
				} else if tc.sent && (len(opened) != 1 || opened[0].Message.GetImageMessage() == nil ||
					len(opened[0].Message.GetImageMessage().GetJPEGThumbnail()) > 0 != tc.thumbnail) {
					t.Errorf("the connector sent %+v; want the one photo, with a thumbnail: %t", opened, tc.thumbnail)
				}
			})
		})
	}
}

// markProgressive returns the JPEG declaring, encoded baseline by Go, marked progressive: its frame header SOF2, and
// its one scan the DC coefficients' first, which is all a progressive image's first scan may hold.
func markProgressive(t *testing.T, declaring []byte) []byte {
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

// hideFrame returns the JPEG jpg with "\xff\x00" after its start, which a decoder skips as extraneous data, then two
// bytes a reader that takes it for a segment would read as its length, reaching past jpg's end to a frame header of
// one grey component, of jpg's size, that no decoder reaches.
func hideFrame(t *testing.T, jpg []byte) []byte {
	sof := bytes.Index(jpg, []byte{0xff, 0xc2})
	if sof < 0 {
		t.Fatal("the JPEG has no progressive frame header")
	}
	rest := jpg[2:]
	length := uint16(len(rest) + 2)
	if length>>8 == 0xff || length&0xff == 0xff {
		t.Fatalf("the hiding length %#x has a marker byte, which a decoder would read", length)
	}
	hidden := append([]byte{0xff, 0xd8, 0xff, 0x00}, binary.BigEndian.AppendUint16(nil, length)...)
	hidden = append(hidden, rest...)
	// SOF0: its length (11) and precision, then the frame's height and width, and one component: its id, sampling
	// 1x1 and table.
	hidden = append(hidden, 0xff, 0xc0, 0, 11, 8)
	return append(hidden, jpg[sof+5], jpg[sof+6], jpg[sof+7], jpg[sof+8], 1, 1, 0x11, 0)
}

// buildOverflowingPNG returns a PNG of one pixel whose header declares it 2147483647x536870912 pixels of 16 bits a
// channel, interlaced: Go's decoder takes the header, whose pixels' 8 bytes each fit in 64 bits, and twice them do not.
func buildOverflowingPNG(t *testing.T) []byte {
	b := budget.EncodePNG(t, 1, 1)
	// IHDR's width (16) and height (20), then its bit depth (24), colour type, compression, filter and interlace (28).
	binary.BigEndian.PutUint32(b[16:], 1<<31-1)
	binary.BigEndian.PutUint32(b[20:], 1<<29)
	b[24], b[28] = 16, 1
	binary.BigEndian.PutUint32(b[29:], crc32.ChecksumIEEE(b[12:29]))
	return b
}

// buildDeclaringWebP returns a lossy WebP of one pixel whose frame header declares it width by height.
func buildDeclaringWebP(t *testing.T, width, height uint16) []byte {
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

// buildExtendedLosslessWebP returns a whole lossless WebP of width by height pixels, each the colour 0, in an extended
// file (VP8X) of that canvas with no alpha: its lossless frame is no transform, no colour cache and five prefix codes
// of one symbol each, so a pixel takes no bits.
func buildExtendedLosslessWebP(width, height uint32) []byte {
	frame := []byte{0x2f}
	frame = binary.LittleEndian.AppendUint32(frame, (width-1)|(height-1)<<14)
	// Least significant bit first: no transform, no colour cache, no meta prefix codes (3 bits), then five simple codes
	// of one 1-bit symbol 0 (1, 0, 0, 0 each).
	frame = append(frame, 0x88, 0x88, 0x08)
	extended := []byte{0, 0, 0, 0}
	extended = append(extended, byte(width-1), byte((width-1)>>8), byte((width-1)>>16))
	extended = append(extended, byte(height-1), byte((height-1)>>8), byte((height-1)>>16))
	body := append([]byte("WEBP"), wrapChunk("VP8X", extended)...)
	body = append(body, wrapChunk("VP8L", frame)...)
	return append(binary.LittleEndian.AppendUint32([]byte("RIFF"), uint32(len(body))), body...)
}

// wrapChunk wraps data in a RIFF chunk of the type, padded to an even length.
func wrapChunk(fourCC string, data []byte) []byte {
	b := binary.LittleEndian.AppendUint32([]byte(fourCC), uint32(len(data)))
	b = append(b, data...)
	if len(data)%2 == 1 {
		b = append(b, 0)
	}
	return b
}

// encodeCameraPhoto returns a baseline 4:2:0 JPEG of width by height pixels, as a phone's camera takes.
func encodeCameraPhoto(t *testing.T, width, height int) []byte {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewYCbCr(image.Rect(0, 0, width, height), image.YCbCrSubsampleRatio420),
		nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}
