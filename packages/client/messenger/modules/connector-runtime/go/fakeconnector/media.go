//go:build fakeconnector

package fakeconnector

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"maunium.net/go/mautrix/mediaproxy"
)

// Direct media (M3d), as WhatsApp serves it once the runtime turns it on:
// the fake names each avatar and photo by a local handle the bridge mints
// (GenerateContentURI) and fetches nothing while it syncs; Download writes
// the picture into the file the runtime gives it, a file answer like
// WhatsApp's. The pictures are drawn here, so the build carries no image.

var _ bridgev2.DirectMediableNetwork = (*Network)(nil)

// picture is one image the script shows: an avatar or a photo message.
type picture struct {
	// id is the source media id the fake names it by.
	id            string
	width, height int
	from, to      color.RGBA
}

var (
	aishaAvatar  = picture{"avatar:aisha", 96, 96, color.RGBA{0xd9, 0x4f, 0x70, 0xff}, color.RGBA{0xf6, 0xb2, 0x6b, 0xff}}
	falconAvatar = picture{"avatar:falcon", 96, 96, color.RGBA{0x20, 0x4d, 0x75, 0xff}, color.RGBA{0x6b, 0xc4, 0xa6, 0xff}}
	lunchPhoto   = picture{"photo:lunch", 480, 320, color.RGBA{0xf2, 0xc1, 0x4e, 0xff}, color.RGBA{0x3a, 0x7d, 0x44, 0xff}}
	pictures     = []picture{aishaAvatar, falconAvatar, lunchPhoto}
)

// avatars are the people with a profile photo; the others show none.
var avatars = map[networkid.UserID]picture{aisha.id: aishaAvatar}

func (network *Network) SetUseDirectMedia() {
	network.directMedia.Store(true)
}

func (network *Network) Download(_ context.Context, mediaID networkid.MediaID, _ map[string]string) (mediaproxy.GetMediaResponse, error) {
	for _, item := range pictures {
		if item.id != string(mediaID) {
			continue
		}
		data, err := item.png()
		if err != nil {
			return nil, err
		}
		return &mediaproxy.GetMediaResponseFile{Callback: func(file *os.File) (*mediaproxy.FileMeta, error) {
			_, err := file.Write(data)
			return &mediaproxy.FileMeta{ContentType: "image/png"}, err
		}}, nil
	}
	return nil, errors.New("the fake source has no such media")
}

// png draws the picture as a diagonal blend of its two colours.
func (item picture) png() ([]byte, error) {
	canvas := image.NewRGBA(image.Rect(0, 0, item.width, item.height))
	span := item.width + item.height
	for y := range item.height {
		for x := range item.width {
			canvas.SetRGBA(x, y, blend(item.from, item.to, x+y, span))
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, canvas); err != nil {
		return nil, err
	}
	return encoded.Bytes(), nil
}

func blend(from, to color.RGBA, step, span int) color.RGBA {
	mix := func(a, b uint8) uint8 { return uint8((int(a)*(span-step) + int(b)*step) / span) }
	return color.RGBA{mix(from.R, to.R), mix(from.G, to.G), mix(from.B, to.B), 0xff}
}

// handle mints the picture's local handle once the runtime turned direct
// media on; without it the fake, like WhatsApp's reupload, has none.
func (network *Network) handle(ctx context.Context, item picture) (id.ContentURIString, error) {
	if !network.directMedia.Load() {
		return "", nil
	}
	return network.bridge.Matrix.GenerateContentURI(ctx, networkid.MediaID(item.id))
}

// avatar is a person's or group's avatar as the bridge takes it, or nil.
func (network *Network) avatar(ctx context.Context, item *picture) (*bridgev2.Avatar, error) {
	if item == nil {
		return nil, nil
	}
	handle, err := network.handle(ctx, *item)
	if err != nil || handle == "" {
		return nil, err
	}
	return &bridgev2.Avatar{ID: networkid.AvatarID(item.id), MXC: handle, Hash: sha256.Sum256([]byte(item.id))}, nil
}

// photoPart is a photo message with its caption, or the caption alone
// without direct media.
func (network *Network) photoPart(ctx context.Context, item picture, caption string) (*bridgev2.ConvertedMessagePart, error) {
	handle, err := network.handle(ctx, item)
	if err != nil {
		return nil, err
	}
	content := &event.MessageEventContent{MsgType: event.MsgText, Body: caption}
	if handle != "" {
		content.MsgType, content.URL = event.MsgImage, handle
		content.Info = &event.FileInfo{MimeType: "image/png", Width: item.width, Height: item.height}
	}
	return &bridgev2.ConvertedMessagePart{Type: event.EventMessage, Content: content}, nil
}
