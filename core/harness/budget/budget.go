// Package budget is the phone's memory budget, as the core's tests hold the core to it: the least memory a phone runs
// the core in, a measure of what a call allocates, and images whose headers declare more pixels than the budget holds,
// as a contact's hostile file can.
package budget

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/jpeg"
	"image/png"
	"runtime/metrics"
	"testing"
)

// Phone is the least memory the core runs in on a phone: the iOS notification extension's limit.
const Phone = 24 << 20

// MeasureHeap returns the bytes the process has allocated on its heap so far, so what a call allocates is the
// difference across it. A test that measures runs alone, not in parallel, so no other test's allocations join it.
func MeasureHeap() uint64 {
	sample := []metrics.Sample{{Name: "/gc/heap/allocs:bytes"}}
	metrics.Read(sample)
	return sample[0].Value.Uint64()
}

// EncodePNG returns a PNG of width by height transparent pixels.
func EncodePNG(t testing.TB, width, height int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// BuildDeclaringPNG returns a PNG of one pixel whose header declares it width by height, as a contact's hostile
// thumbnail can.
func BuildDeclaringPNG(t testing.TB, width, height uint32) []byte {
	t.Helper()
	b := EncodePNG(t, 1, 1)
	// The signature (8 bytes), then IHDR: its length (4), type (4), width (4) and height (4), ..., and its CRC at 29.
	binary.BigEndian.PutUint32(b[16:], width)
	binary.BigEndian.PutUint32(b[20:], height)
	binary.BigEndian.PutUint32(b[29:], crc32.ChecksumIEEE(b[12:29]))
	return b
}

// BuildDeclaringJPEG returns a JPEG of one pixel whose frame header declares it width by height.
func BuildDeclaringJPEG(t testing.TB, width, height uint16) []byte {
	t.Helper()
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
