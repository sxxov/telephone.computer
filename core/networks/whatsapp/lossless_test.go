package whatsapp_test

import (
	"encoding/binary"
	"testing"
)

// bitWriter writes a VP8L bitstream: a value's bits least significant first, and a Huffman code's most significant
// first, as x/image/vp8l reads them.
type bitWriter struct {
	b []byte
	n uint
}

// put writes the n low bits of v.
func (w *bitWriter) put(v uint32, n uint) {
	for i := range n {
		if w.n%8 == 0 {
			w.b = append(w.b, 0)
		}
		w.b[len(w.b)-1] |= byte(v>>i&1) << (w.n % 8)
		w.n++
	}
}

// writeCode writes the Huffman code c of n bits.
func (w *bitWriter) writeCode(c uint32, n uint) {
	for i := n; i > 0; i-- {
		w.put(c>>(i-1)&1, 1)
	}
}

// codeLengthOrder is the order a tree's code length codes come in.
var codeLengthOrder = [19]uint32{17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15}

// writeOneSymbol writes a simple tree of the one symbol 0, which takes no bits to code.
func (w *bitWriter) writeOneSymbol() { w.put(1, 1); w.put(0, 1); w.put(0, 1); w.put(0, 1) }

// writeSameLength writes a tree of count symbols, from 0, each of the code length length, coded by a tree of the one
// length, which takes no bits a symbol.
func (w *bitWriter) writeSameLength(length, count, alphabet uint32) {
	codes := uint32(0)
	for codes < 19 && codeLengthOrder[codes] != length {
		codes++
	}
	codes++
	w.put(0, 1)
	w.put(codes-4, 4)
	for i := range codes {
		w.put(map[bool]uint32{true: 1}[codeLengthOrder[i] == length], 3)
	}
	if count == alphabet {
		w.put(0, 1)
		return
	}
	// The symbols' count, less two, in 2+2k bits.
	k := uint32(0)
	for count-2 >= 1<<(2+2*k) {
		k++
	}
	w.put(1, 1)
	w.put(k, 3)
	w.put(count-2, uint(2+2*k))
}

// writeLargestGreen writes a valid tree of all 2328 symbols a green tree with an 11-bit colour cache holds, 1768 of
// code length 11 and 560 of 12, the most nodes a tree takes: its code lengths coded by 16 (repeat the last, 1 bit), 11
// and 12 (2 bits each).
func (w *bitWriter) writeLargestGreen() {
	w.put(0, 1)
	w.put(14, 4) // 18 code length codes, to 12
	for _, length := range codeLengthOrder[:18] {
		w.put(map[uint32]uint32{16: 1, 11: 2, 12: 2}[length], 3)
	}
	w.put(0, 1)
	for _, run := range []struct{ code, count uint32 }{{0b10, 1768}, {0b11, 560}} {
		w.writeCode(run.code, 2)
		for left := run.count - 1; left > 0; {
			repeat := min(left, 6)
			if left-repeat > 0 && left-repeat < 3 {
				repeat = left - 3
			}
			w.writeCode(0, 1)
			w.put(repeat-3, 2)
			left -= repeat
		}
	}
}

// buildLosslessBomb returns the bitstream of a lossless image of 204x204 pixels, its header included if header, whose
// 2601 tiles of 4x4 name 2599 groups of Huffman trees, each as large as trees go, in about 440 KB: no pixel follows.
func buildLosslessBomb(header bool) []byte {
	w := &bitWriter{}
	if header {
		w.put(0x2f, 8)
		w.put(203, 14)
		w.put(203, 14)
		w.put(0, 4)
	}
	w.put(0, 1)                    // no transform
	w.put(1, 1)                    // a colour cache,
	w.put(11, 4)                   // of 11 bits
	w.put(1, 1)                    // meta prefix codes,
	w.put(0, 3)                    // in tiles of 4x4: 51x51 of them
	w.put(0, 1)                    // the meta image: no colour cache, its green the group's low byte, its red the high
	w.writeSameLength(8, 256, 280) // green
	w.writeSameLength(4, 16, 256)  // red
	w.writeOneSymbol()             // blue
	w.writeOneSymbol()             // alpha
	w.writeOneSymbol()             // distance
	for tile := range uint32(51 * 51) {
		group := tile % 2599
		w.writeCode(group&0xff, 8)
		w.writeCode(group>>8, 4)
	}
	for range 2599 {
		w.writeLargestGreen()
		for range 3 {
			w.writeSameLength(8, 256, 256)
		}
		w.writeOneSymbol()
	}
	return w.b
}

// wrapLosslessBomb wraps buildLosslessBomb's frame in a WebP.
func wrapLosslessBomb() []byte {
	body := append([]byte("WEBP"), wrapChunk("VP8L", buildLosslessBomb(true))...)
	return append(binary.LittleEndian.AppendUint32([]byte("RIFF"), uint32(len(body))), body...)
}

// buildAlphaBomb returns an extended WebP of 204x204 pixels whose alpha is buildLosslessBomb's bitstream, compressed
// (method 1), then buildDeclaringWebP's lossy frame, declaring the same size.
func buildAlphaBomb(t *testing.T) []byte {
	extended := []byte{0x10, 0, 0, 0, 203, 0, 0, 203, 0, 0} // alpha, then the canvas's width and height, less one
	body := append([]byte("WEBP"), wrapChunk("VP8X", extended)...)
	body = append(body, wrapChunk("ALPH", append([]byte{0x01}, buildLosslessBomb(false)...))...)
	body = append(body, buildDeclaringWebP(t, 204, 204)[12:]...)
	return append(binary.LittleEndian.AppendUint32([]byte("RIFF"), uint32(len(body))), body...)
}
