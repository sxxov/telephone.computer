package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"strings"

	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/sensitive"
)

// errMediaJSON is a part's media_json that does not decode. It wraps the decoder's error as sensitive, since that
// may quote the media's file name or a contact's name, so the app is told only this.
var errMediaJSON = errors.New("a message part's media does not decode")

// buildSummary returns a message part in one line, as MessageSummary carries it, from its row: its sender's name (none
// for the user's own), its text, and its media as media_json holds it. The read that shows it decides whose name
// senderName is. A part deleted for everyone shows only that it was. Its text is the row's (the body, or a media part's
// caption); with neither, a document shows its file name and a contact card its contact's name. classifyMedia is the
// one place a part's kind is worked out, so every read that shows one calls this.
func buildSummary(senderName string, fromMe bool, text, mediaJSON string, deleted bool) (
	*corev1.MessageSummary, error,
) {
	senderName = findTimelineSenderName(senderName, fromMe)
	if deleted {
		return &corev1.MessageSummary{SenderName: senderName, FromMe: fromMe, Deleted: true,
			MediaKind: corev1.MediaKind_MEDIA_KIND_NONE, Kind: corev1.RowKind_ROW_KIND_MESSAGE}, nil
	}
	media, err := classifyMedia(mediaJSON)
	if err != nil {
		return nil, err
	}
	if text == "" {
		text = media.name
	}
	return &corev1.MessageSummary{SenderName: senderName, FromMe: fromMe, Text: text, MediaKind: media.kind,
		DurationMs: media.durationMs, Kind: corev1.RowKind_ROW_KIND_MESSAGE}, nil
}

// media is what classifyMedia finds in a part's media: its kind, a voice note's length, and the name a document or a
// contact card shows when it has no caption.
type media struct {
	kind       corev1.MediaKind
	durationMs uint32
	name       string
}

// capKinds is the kind of each of upstream's media classes (event.MessageEventContent.GetCapMsgType) that maps to one
// alone. classifyMedia reads a voice note, with its length, and a file, a document or a contact card, itself.
var capKinds = map[event.CapabilityMsgType]corev1.MediaKind{
	event.MsgImage:      corev1.MediaKind_MEDIA_KIND_PHOTO,
	event.MsgVideo:      corev1.MediaKind_MEDIA_KIND_VIDEO,
	event.CapMsgGIF:     corev1.MediaKind_MEDIA_KIND_GIF,
	event.MsgAudio:      corev1.MediaKind_MEDIA_KIND_AUDIO,
	event.CapMsgSticker: corev1.MediaKind_MEDIA_KIND_STICKER,
}

// classifyMedia returns the kind of a part's media, as its row's media_json holds it: the Matrix content's media
// fields, in upstream's own encoding (core/bridge's buildContent), or empty for a part of text alone. Upstream's own
// GetCapMsgType classes it, as bridgev2 does to check a send against a chat's capabilities, so a GIF, a voice note and
// a sticker are what mautrix's connectors mark as one. A voice note carries its length from its info. A file of
// text/vcard is a contact card, which mautrix's connectors name <contact>.vcf; any other file is a document.
func classifyMedia(mediaJSON string) (media, error) {
	if mediaJSON == "" {
		return media{kind: corev1.MediaKind_MEDIA_KIND_NONE}, nil
	}
	var c event.MessageEventContent
	if err := json.Unmarshal([]byte(mediaJSON), &c); err != nil {
		return media{}, fmt.Errorf("%w: %w", errMediaJSON, sensitive.WrapErr(err))
	}
	class := c.GetCapMsgType()
	switch {
	case class == event.CapMsgVoice:
		return media{kind: corev1.MediaKind_MEDIA_KIND_VOICE, durationMs: uint32(c.GetInfo().Duration)}, nil
	case class == event.MsgFile && isVCard(c.GetInfo().MimeType):
		return media{kind: corev1.MediaKind_MEDIA_KIND_CONTACT,
			name: strings.TrimSuffix(c.GetFileName(), ".vcf")}, nil
	case class == event.MsgFile:
		return media{kind: corev1.MediaKind_MEDIA_KIND_DOCUMENT, name: c.GetFileName()}, nil
	case c.MsgType == event.MsgLocation:
		return media{kind: corev1.MediaKind_MEDIA_KIND_LOCATION}, nil
	}
	if kind, ok := capKinds[class]; ok {
		return media{kind: kind}, nil
	}
	return media{kind: corev1.MediaKind_MEDIA_KIND_NONE}, nil
}

// isVCard reports whether a media type is a contact card's: text/vcard, or text/x-vcard as older senders name it.
func isVCard(mediaType string) bool {
	t, _, err := mime.ParseMediaType(mediaType)
	return err == nil && (t == "text/vcard" || t == "text/x-vcard")
}
