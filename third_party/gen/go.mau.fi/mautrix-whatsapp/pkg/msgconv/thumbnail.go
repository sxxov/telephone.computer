// mautrix-whatsapp - A Matrix-WhatsApp puppeting bridge.
// Copyright (C) 2024 Tulir Asokan
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package msgconv

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"os"

	"github.com/rs/zerolog"
	"go.mau.fi/util/ffmpeg"
	"golang.org/x/image/draw"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

const thumbnailMaxSize = 72
const thumbnailMinSize = 24

// maxDecodeBytes is the most memory decoding one image may take. Go's decoders allocate every pixel an image's header
// declares before they read one, so an image is checked by its header alone (checkDecodeSize) before it is decoded.
// 24 MiB is about the least a phone gives the bridge, as in an iOS notification extension.
const maxDecodeBytes = 24 << 20

// errDecodeTooLarge is an image whose decode would take more memory than maxDecodeBytes.
var errDecodeTooLarge = errors.New("image is too large to decode")

// checkDecodeSize reads the header of source, whose config is cfg, and refuses an image whose decoding would take more
// than maxDecodeBytes with canvas more bytes, which the caller allocates beside the decoded image. It leaves source
// at its start.
func checkDecodeSize(source io.Reader, cfg image.Config, format string, canvas func(image.Config) int64) error {
	tooLarge := fmt.Errorf("%w (%dx%d %s)", errDecodeTooLarge, cfg.Width, cfg.Height, format)
	// A decoder takes at least a byte a pixel, so an image of more pixels, or of a longer side, is refused before its
	// bytes are counted, which could overflow.
	if int64(cfg.Width)*int64(cfg.Height) > maxDecodeBytes || max(cfg.Width, cfg.Height) > maxDecodeBytes {
		return tooLarge
	}
	size, ok := decodeSize(bufio.NewReader(source), cfg, format)
	if err := seekToStart(source); err != nil {
		return fmt.Errorf("failed to seek file after reading image header: %w", err)
	}
	if !ok || size+canvas(cfg) > maxDecodeBytes {
		return tooLarge
	}
	return nil
}

// noCanvas is the canvas of a caller that allocates nothing of the image's size beside it.
func noCanvas(image.Config) int64 { return 0 }

// decodeSize is about the bytes Go's decoder of format allocates to decode source, from its start, whose header
// declares cfg, or false if source's header cannot be read for it.
func decodeSize(source *bufio.Reader, cfg image.Config, format string) (int64, bool) {
	pixels := int64(cfg.Width) * int64(cfg.Height)
	switch format {
	case "jpeg":
		return jpegDecodeSize(source, cfg, pixels)
	case "png":
		size := pixels * bytesPerPixel(cfg.ColorModel)
		// An interlaced (Adam7) image decodes each pass into an image of its own before it merges them.
		if header, _ := source.Peek(29); len(header) == 29 && header[28] == 1 {
			size *= 2
		}
		return size, true
	case "webp":
		return webpDecodeSize(source, cfg, pixels), true
	default:
		return pixels * bytesPerPixel(cfg.ColorModel), true
	}
}

// bytesPerPixel is the bytes a pixel of an image of model takes.
func bytesPerPixel(model color.Model) int64 {
	switch model {
	case color.GrayModel, color.AlphaModel:
		return 1
	case color.Gray16Model, color.Alpha16Model:
		return 2
	case color.RGBA64Model, color.NRGBA64Model:
		return 8
	}
	if _, ok := model.(color.Palette); ok {
		return 1
	}
	return 4
}

// webpDecodeSize is the bytes x/image/webp allocates to decode source, of cfg and pixels, by the chunks it holds: its
// frame's, whose header an extended file's (VP8X) stands in for in the image's config, and its alpha's.
func webpDecodeSize(source *bufio.Reader, cfg image.Config, pixels int64) int64 {
	lossless, alpha := int64(-1), int64(-1)
	if _, err := source.Discard(12); err == nil {
		var header [8]byte
		for {
			if _, err := io.ReadFull(source, header[:]); err != nil {
				break
			}
			n := int64(binary.LittleEndian.Uint32(header[4:]))
			switch string(header[:4]) {
			case "VP8L":
				lossless = n
			case "ALPH":
				alpha = n
			}
			if _, err := source.Discard(int(n + n&1)); err != nil {
				break
			}
		}
	}
	switch {
	case lossless >= 0:
		// A lossless image, which an inverse transform can copy once, and its Huffman trees.
		return pixels*8 + vp8lTreesSize(lossless, cfg)
	case alpha >= 0:
		// A lossy image and its alpha, which can be a lossless image of 4 bytes a pixel, and its Huffman trees.
		return pixels*7 + vp8lTreesSize(alpha, cfg)
	default:
		return pixels * 2 // a lossy image, 4:2:0, in 16-pixel macroblocks
	}
}

// The most bytes x/image/vp8l allocates for one group of five Huffman trees: the group itself (five trees of a node
// slice and a 128-entry table), the nodes of its largest trees (2*symbols-1 nodes of 8 bytes; a green tree holds up to
// 280 symbols and an 11-bit colour cache's 2048, the red, blue and alpha 256, the distance 40), and the code lengths
// read before a tree is built (4 bytes a symbol).
const (
	vp8lGroup       = 5 * (24 + 128*4)
	vp8lGroupNodes  = ((2*2328 - 1) + 3*(2*256-1) + (2*40 - 1)) * 8
	vp8lCodeLengths = 2328 * 4
)

// vp8lTreesSize bounds the bytes x/image/vp8l allocates for the Huffman trees of a lossless bitstream of n bytes and
// cfg's size. The groups do not follow from the header: the image's groups are at most 2600 (vp8l's limit), one a tile
// of at least 4x4 pixels, and each takes at least 20 bits (five trees of one symbol), whatever trees it holds; its
// transforms' images and its meta image take a group each. The bound is that many groups of the largest trees.
func vp8lTreesSize(n int64, cfg image.Config) int64 {
	tiles := int64((cfg.Width+3)/4) * int64((cfg.Height+3)/4)
	groups := min(2600, tiles, n*8/20+1) + 5
	return groups*(vp8lGroup+vp8lGroupNodes) + vp8lCodeLengths
}

// jpegDecodeSize is the bytes Go's JPEG decoder allocates to decode source, from the frame header it reads: a byte for
// each of its components' samples, as the components' sampling factors give them in whole blocks, four more for each
// that a progressive image keeps as coefficients between its scans, and four a pixel for an RGB or CMYK image, which
// it converts. It reads the markers as the decoder does, and is false if it finds no frame header before a scan.
func jpegDecodeSize(source *bufio.Reader, cfg image.Config, pixels int64) (int64, bool) {
	if _, err := source.Discard(2); err != nil {
		return 0, false
	}
	for {
		// The decoder skips any byte but 0xff before a marker, and "\xff\x00", as extraneous data, and any number of
		// 0xff fill bytes before a marker's code.
		b, err := source.ReadByte()
		if err != nil {
			return 0, false
		} else if b != 0xff {
			continue
		}
		marker, err := source.ReadByte()
		if err != nil {
			return 0, false
		} else if marker == 0x00 {
			continue
		}
		for marker == 0xff {
			if marker, err = source.ReadByte(); err != nil {
				return 0, false
			}
		}
		switch {
		case marker == 0xd9 || marker == 0xda: // the image's end, or a scan, before any frame header
			return 0, false
		case marker >= 0xd0 && marker <= 0xd7: // a restart marker, which has no segment
			continue
		}
		var length [2]byte
		if _, err := io.ReadFull(source, length[:]); err != nil {
			return 0, false
		}
		n := int(binary.BigEndian.Uint16(length[:]))
		if n < 2 {
			return 0, false
		} else if marker != 0xc0 && marker != 0xc1 && marker != 0xc2 {
			if _, err := source.Discard(n - 2); err != nil {
				return 0, false
			}
			continue
		}
		frame := make([]byte, n-2)
		read, _ := io.ReadFull(source, frame)
		frame = frame[:read]
		if len(frame) < 6 || len(frame) < 6+3*int(frame[5]) {
			return 0, false
		}
		components := frame[6 : 6+3*int(frame[5])]
		hMax, vMax := int64(1), int64(1)
		for c := 0; c < len(components); c += 3 {
			hMax, vMax = max(hMax, int64(components[c+1]>>4)), max(vMax, int64(components[c+1]&0x0f))
		}
		blocksX := (int64(cfg.Width) + 8*hMax - 1) / (8 * hMax)
		blocksY := (int64(cfg.Height) + 8*vMax - 1) / (8 * vMax)
		var samples int64
		for c := 0; c < len(components); c += 3 {
			samples += blocksX * blocksY * int64(components[c+1]>>4) * int64(components[c+1]&0x0f) * 64
		}
		size := samples
		if marker == 0xc2 {
			size += samples * 4
		}
		if cfg.ColorModel != color.YCbCrModel && cfg.ColorModel != color.GrayModel {
			size += pixels * 4
		}
		return size, true
	}
}

func createThumbnailAndGetSize(source io.Reader, pngThumbnail bool) ([]byte, int, int, error) {
	src, err := decodeImage(source, noCanvas)
	if err != nil {
		return nil, 0, 0, fmt.Errorf("failed to decode thumbnail: %w", err)
	}
	imageBounds := src.Bounds()
	width, height := imageBounds.Max.X, imageBounds.Max.Y
	var img image.Image
	if width <= thumbnailMaxSize && height <= thumbnailMaxSize {
		// No need to resize
		img = src
	} else {
		if width == height {
			width = thumbnailMaxSize
			height = thumbnailMaxSize
		} else if width < height {
			width /= height / thumbnailMaxSize
			height = thumbnailMaxSize
		} else {
			height /= width / thumbnailMaxSize
			width = thumbnailMaxSize
		}
		if width < thumbnailMinSize {
			width = thumbnailMinSize
		}
		if height < thumbnailMinSize {
			height = thumbnailMinSize
		}
		dst := image.NewRGBA(image.Rect(0, 0, width, height))
		draw.NearestNeighbor.Scale(dst, dst.Rect, src, src.Bounds(), draw.Over, nil)
		img = dst
	}

	var buf bytes.Buffer
	if pngThumbnail {
		err = png.Encode(&buf, img)
	} else {
		err = jpeg.Encode(&buf, img, &jpeg.Options{Quality: jpeg.DefaultQuality})
	}
	if err != nil {
		return nil, width, height, fmt.Errorf("failed to re-encode thumbnail: %w", err)
	}
	return buf.Bytes(), width, height, nil
}

func createThumbnail(source io.Reader, png bool) ([]byte, error) {
	data, _, _, err := createThumbnailAndGetSize(source, png)
	return data, err
}

func createVideoThumbnail(ctx context.Context, source *os.File, mime string) ([]byte, error) {
	demuxer := ffmpeg.DemuxerFromMime(mime)
	if demuxer == "" {
		return nil, fmt.Errorf("%w %s for thumbnail", bridgev2.ErrUnsupportedMediaType, mime)
	}
	framePath, err := ffmpeg.ConvertPath(ctx, source.Name(), ".jpg", []string{"-f", demuxer}, []string{"-frames:v", "1", "-vf", "scale='if(gt(iw,ih),min(960,iw),-2)':'if(gt(iw,ih),-2,min(960,ih))'", "-update", "1", "-f", "image2"}, false)
	if err != nil {
		return nil, fmt.Errorf("failed to extract first frame: %w", err)
	}
	var frameFile *os.File
	defer func() {
		if frameFile != nil {
			_ = frameFile.Close()
		}
		_ = os.Remove(framePath)
	}()
	frameFile, err = os.Open(framePath)
	if err != nil {
		return nil, fmt.Errorf("failed to open first frame: %w", err)
	}
	return createThumbnail(frameFile, false)
}

func (mc *MessageConverter) downloadThumbnail(ctx context.Context, original *os.File, thumbnailURL id.ContentURIString, thumbnailFile *event.EncryptedFileInfo, png bool) (thumbnail []byte, err error) {
	if len(thumbnailURL) > 0 || thumbnailFile != nil {
		downloadErr := mc.Bridge.Bot.DownloadMediaToFile(ctx, thumbnailURL, thumbnailFile, false, func(file *os.File) error {
			thumbnail, err = createThumbnail(file, png)
			return nil
		})
		if downloadErr == nil {
			return
		}
		zerolog.Ctx(ctx).Warn().Err(downloadErr).Msg("Failed to download thumbnail in event, falling back to generating thumbnail from source")
	}
	return createThumbnail(original, png)
}
