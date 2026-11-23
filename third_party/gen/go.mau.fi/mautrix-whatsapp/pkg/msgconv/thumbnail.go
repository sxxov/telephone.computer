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
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"

	"github.com/rs/zerolog"
	"golang.org/x/image/draw"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

const thumbnailMaxSize = 72
const thumbnailMinSize = 24

// maxDecodeBytes is the most memory decoding one image may take. Go's decoders allocate every pixel an image's header
// declares before they read one, so an image is checked by its header alone (checkDecodeSize) before it is decoded.
// 24 MiB is about the least a phone gives the bridge, as in an iOS notification extension.
const maxDecodeBytes = 24 << 20

// checkDecodeSize reads source's header and refuses an image whose decoding would take more than maxDecodeBytes
// with canvas more bytes, which the caller allocates beside the decoded image.
func checkDecodeSize(source []byte, canvas func(image.Config) int64) error {
	cfg, format, err := image.DecodeConfig(bytes.NewReader(source))
	if err != nil {
		return err
	}
	tooLarge := fmt.Errorf("image is too large to decode (%dx%d %s)", cfg.Width, cfg.Height, format)
	// A decoder takes at least a byte a pixel, so an image of more pixels, or of a longer side, is refused before its
	// bytes are counted, which could overflow.
	if int64(cfg.Width)*int64(cfg.Height) > maxDecodeBytes || max(cfg.Width, cfg.Height) > maxDecodeBytes {
		return tooLarge
	}
	size, ok := decodeSize(source, cfg, format)
	if !ok || size+canvas(cfg) > maxDecodeBytes {
		return tooLarge
	}
	return nil
}

// noCanvas is the canvas of a caller that allocates nothing of the image's size beside it.
func noCanvas(image.Config) int64 { return 0 }

// decodeSize is about the bytes Go's decoder of format allocates to decode source, whose header declares cfg, or false
// if source's header cannot be read for it.
func decodeSize(source []byte, cfg image.Config, format string) (int64, bool) {
	pixels := int64(cfg.Width) * int64(cfg.Height)
	switch format {
	case "jpeg":
		return jpegDecodeSize(source, cfg, pixels)
	case "png":
		size := pixels * bytesPerPixel(cfg.ColorModel)
		// An interlaced (Adam7) image decodes each pass into an image of its own before it merges them.
		if len(source) > 28 && source[28] == 1 {
			size *= 2
		}
		return size, true
	case "webp":
		return webpDecodeSize(source, pixels), true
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

// webpDecodeSize is the bytes x/image/webp allocates to decode source, of pixels, by the chunks it holds: its frame's,
// whose header an extended file's (VP8X) stands in for in the image's config.
func webpDecodeSize(source []byte, pixels int64) int64 {
	lossless, alpha := false, false
	for i := int64(12); i+8 <= int64(len(source)); {
		switch string(source[i : i+4]) {
		case "VP8L":
			lossless = true
		case "ALPH":
			alpha = true
		}
		n := int64(binary.LittleEndian.Uint32(source[i+4:]))
		i += 8 + n + n&1
	}
	switch {
	case lossless:
		return pixels * 8 // a lossless image, which an inverse transform can copy once
	case alpha:
		return pixels * 7 // a lossy image and its alpha, which can be a lossless image of 4 bytes a pixel
	default:
		return pixels * 2 // a lossy image, 4:2:0, in 16-pixel macroblocks
	}
}

// jpegDecodeSize is the bytes Go's JPEG decoder allocates to decode source, from the frame header it reads: a byte for
// each of its components' samples, as the components' sampling factors give them in whole blocks, four more for each
// that a progressive image keeps as coefficients between its scans, and four a pixel for an RGB or CMYK image, which
// it converts. It reads the markers as the decoder does, and is false if it finds no frame header before a scan.
func jpegDecodeSize(source []byte, cfg image.Config, pixels int64) (int64, bool) {
	for i := 2; i+1 < len(source); {
		// The decoder skips any byte but 0xff before a marker, and "\xff\x00", as extraneous data, and any number of
		// 0xff fill bytes before a marker's code.
		if source[i] != 0xff {
			i++
			continue
		} else if source[i+1] == 0x00 {
			i += 2
			continue
		}
		j := i + 1
		for j < len(source) && source[j] == 0xff {
			j++
		}
		if j+2 >= len(source) {
			return 0, false
		}
		marker := source[j]
		switch {
		case marker == 0xd9 || marker == 0xda: // the image's end, or a scan, before any frame header
			return 0, false
		case marker >= 0xd0 && marker <= 0xd7: // a restart marker, which has no segment
			i = j + 1
			continue
		}
		n := int(binary.BigEndian.Uint16(source[j+1:]))
		if n < 2 {
			return 0, false
		} else if marker != 0xc0 && marker != 0xc1 && marker != 0xc2 {
			i = j + 1 + n
			continue
		}
		frame := source[j+3 : min(len(source), j+1+n)]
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
	return 0, false
}

func createThumbnailAndGetSize(source []byte, pngThumbnail bool) ([]byte, int, int, error) {
	if err := checkDecodeSize(source, noCanvas); err != nil {
		return nil, 0, 0, fmt.Errorf("failed to decode thumbnail: %w", err)
	}
	src, _, err := image.Decode(bytes.NewReader(source))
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

func createThumbnail(source []byte, png bool) ([]byte, error) {
	data, _, _, err := createThumbnailAndGetSize(source, png)
	return data, err
}

func (mc *MessageConverter) downloadThumbnail(ctx context.Context, original []byte, thumbnailURL id.ContentURIString, thumbnailFile *event.EncryptedFileInfo, png bool) ([]byte, error) {
	if len(thumbnailURL) == 0 && thumbnailFile == nil {
		// just fall back to making thumbnail of original
	} else if thumbnail, err := mc.Bridge.Bot.DownloadMedia(ctx, thumbnailURL, thumbnailFile); err != nil {
		zerolog.Ctx(ctx).Warn().Err(err).Msg("Failed to download thumbnail in event, falling back to generating thumbnail from source")
	} else {
		return createThumbnail(thumbnail, png)
	}
	return createThumbnail(original, png)
}
