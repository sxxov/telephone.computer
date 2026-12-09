package llm

import (
	"bytes"
	"context"

	"telephone.computer/shared/sensitive"
)

// ImageBytesMax bounds one image: its base64 stays inside the window's media buffer.
const ImageBytesMax = 12 << 20

// imageMagic is how each image type the model takes starts; webp's RIFF header holds WEBP at offset 8.
var imageMagic = []struct {
	mediaType string
	prefix    []byte
	at        int
}{
	{"image/png", []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, 0},
	{"image/jpeg", []byte{0xff, 0xd8, 0xff}, 0},
	{"image/gif", []byte("GIF87a"), 0},
	{"image/gif", []byte("GIF89a"), 0},
	{"image/webp", []byte("WEBP"), 8},
}

// mapImageType is the image type media starts like, or "" for none the model takes.
func mapImageType(media sensitive.Media) string {
	data := sensitive.RevealMedia(media)
	for _, magic := range imageMagic {
		if len(data) >= magic.at+len(magic.prefix) && bytes.Equal(data[magic.at:magic.at+len(magic.prefix)], magic.prefix) &&
			(magic.mediaType != "image/webp" || bytes.HasPrefix(data, []byte("RIFF"))) {
			return magic.mediaType
		}
	}
	return ""
}

// Image is one image for describe_media.
type Image struct {
	Type  string
	Bytes sensitive.Media
}

// DescribeImage returns the printed text an image shows; ChooseMediaTask routes the image to it.
func (g *Gateway) DescribeImage(ctx context.Context, call Call, image Image) (sensitive.Text, error) {
	var out string
	instructions := findPrompt(DescribeMedia).text
	err := g.askStructuredResponse(ctx, call, DescribeMedia, instructions, encodeDescribe(image), func(answer []byte) bool {
		var ok bool
		out, ok = parseTextAnswer(answer)
		return ok
	})
	return sensitive.NewText(out), err
}
