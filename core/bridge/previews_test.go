package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
)

// The parts below are as mautrix-whatsapp's msgconv (v0.2611.0) converts one. A part with no caption has an empty
// body, since msgconv takes the body from the file name before it names the file; a sticker has no file name.

// klcc is a location's body and formatted body, which msgconv makes from the pin's name, address and map link.
const (
	klccBody      = "Location: " + sink.Sentinel + "\nhttps://maps.google.com/?q=3.15790,101.71200"
	klccFormatted = `Location: <a href="https://maps.google.com/?q=3.15790,101.71200">` + sink.Sentinel + `</a>`
)

// makeVoiceNote returns a voice note of a length, with its waveform, as msgconv converts one.
func makeVoiceNote(uri id.ContentURIString, ms int) *event.MessageEventContent {
	return &event.MessageEventContent{MsgType: event.MsgAudio, FileName: "Voice message.ogg", URL: uri,
		Info: &event.FileInfo{MimeType: "audio/ogg; codecs=opus", Duration: ms}, MSC3245Voice: &event.MSC3245Voice{},
		MSC1767Audio: &event.MSC1767Audio{Duration: ms, Waveform: []int{0, 12, 40, 7}}}
}

// previewCases are a part each, and the kind, length and text of the chat list's preview of it once this side has
// written it. uri names the part's media.
var previewCases = map[string]struct {
	evtType event.Type
	content func(uri id.ContentURIString) *event.MessageEventContent
	extra   map[string]any
	want    *corev1.MessageSummary
}{
	"a photo with its caption": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, Body: "look", FileName: "image.jpg", URL: uri,
			Info: &event.FileInfo{MimeType: "image/jpeg"}}
	}, want: &corev1.MessageSummary{Text: "look", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO}},
	"a video": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 9000}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VIDEO}},
	"a GIF with the mark in the part's extra": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 2000}}
	}, extra: map[string]any{"info": map[string]any{string(event.CapMsgGIF): true}},
		want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_GIF}},
	"a GIF with the parsed mark": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 2000, MauGIF: true}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_GIF}},
	"a voice note with its length": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return makeVoiceNote(uri, 7000)
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE, DurationMs: 7000}},
	"a voice note of a negative length": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return makeVoiceNote(uri, -1000)
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE}},
	"an audio file": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgAudio, FileName: "audio.mp3", URL: uri,
			Info:         &event.FileInfo{MimeType: "audio/mpeg", Duration: 200000},
			MSC1767Audio: &event.MSC1767Audio{Duration: 200000}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_AUDIO}},
	"a document by its file name": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, FileName: "Q3 report.pdf", URL: uri,
			Info: &event.FileInfo{MimeType: "application/pdf"}}
	}, want: &corev1.MessageSummary{Text: "Q3 report.pdf", MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a document by its caption": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, Body: "the report", FileName: "Q3 report.pdf",
			URL: uri, Info: &event.FileInfo{MimeType: "application/pdf"}}
	}, want: &corev1.MessageSummary{Text: "the report", MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a contact card by its contact's name": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, Body: "Siti Nur.vcf", FileName: "Siti Nur.vcf",
			URL: uri, Info: &event.FileInfo{MimeType: "text/vcard"}}
	}, want: &corev1.MessageSummary{Text: "Siti Nur", MediaKind: corev1.MediaKind_MEDIA_KIND_CONTACT}},
	"a sticker": {evtType: event.EventSticker, content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{URL: uri, Info: &event.FileInfo{MimeType: "image/webp"}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_STICKER}},
	"a location": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgLocation, GeoURI: "geo:3.15790,101.71200", Body: klccBody,
			Format: event.FormatHTML, FormattedBody: klccFormatted, Info: &event.FileInfo{ThumbnailURL: uri,
				ThumbnailInfo: &event.FileInfo{MimeType: "image/jpeg", Width: 100, Height: 100}}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_LOCATION}},
}

func TestEachMediaPartThisSideWritesPreviewsInTheListAsItsKind(t *testing.T) {
	t.Parallel()
	for name, tc := range previewCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.sendPart(t.Context(), tc.evtType, tc.content, tc.extra); err != nil {
				t.Fatal(err)
			}
			got, err := readPreview(t.Context(), b.store)
			if err != nil {
				t.Fatal(err)
			}
			if got.MediaKind != tc.want.MediaKind || got.DurationMs != tc.want.DurationMs {
				t.Errorf("the preview kind and length = %v, %d ms; want %v, %d ms",
					got.MediaKind, got.DurationMs, tc.want.MediaKind, tc.want.DurationMs)
			}
			if got.Text != tc.want.Text {
				t.Error("the preview text differs from the expected text")
			}
		})
	}
}

// A location's name, address and link are in its body, so its media keeps that; its text, which the timeline shows
// and search indexes, stays empty, as a photo's with no caption does. Its formatted body is the network's raw markup,
// whose link no one has checked, and markup reaches a row only through the one sanitizer, so the media drops it.
func TestALocationKeepsItsPlaceInItsMediaAndNotInItsText(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.sendPart(t.Context(), event.EventMessage, previewCases["a location"].content, nil); err != nil {
		t.Fatal(err)
	}
	content, text, err := readPart(t.Context(), b)
	if err != nil {
		t.Fatal(err)
	}
	if text != "" || content.Body != klccBody || content.Format != "" || content.FormattedBody != "" ||
		content.GeoURI != "geo:3.15790,101.71200" || content.Info.GetThumbnailInfo().Width != 100 {
		t.Error("want the pin's place and thumbnail in media, with empty row text and markup")
	}
}

// A voice note's media keeps its audio as upstream marks it: its length and its waveform. A negative length, which
// no network means, is kept as none, beside the waveform.
func TestAVoiceNoteKeepsItsAudioAndANegativeLengthAsNone(t *testing.T) {
	t.Parallel()
	for ms, want := range map[int]int{7000: 7000, -1000: 0} {
		b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.sendPart(t.Context(), event.EventMessage, func(uri id.ContentURIString) *event.MessageEventContent {
			return makeVoiceNote(uri, ms)
		}, nil); err != nil {
			t.Fatal(err)
		}
		content, _, err := readPart(t.Context(), b)
		if err != nil {
			t.Fatal(err)
		}
		if content.MSC3245Voice == nil || content.Info.Duration != want || content.MSC1767Audio == nil ||
			content.MSC1767Audio.Duration != want || !reflect.DeepEqual(content.MSC1767Audio.Waveform, []int{0, 12, 40, 7}) {
			t.Errorf("a voice note of %d ms: media %+v, audio %+v; want the voice mark, %d ms and the waveform", ms,
				content, content.MSC1767Audio, want)
		}
	}
}

func TestViewLimitedMediaKeepsItsLimitInTheRow(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	limit := event.BeeperViewLimitedMedia{Type: "count", Count: 1}
	if err := b.sendPart(t.Context(), event.EventMessage, func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, URL: uri, BeeperViewLimited: &limit}
	}, nil); err != nil {
		t.Fatal(err)
	}
	content, _, err := readPart(t.Context(), b)
	if err != nil {
		t.Fatal(err)
	}
	if content.BeeperViewLimited == nil || *content.BeeperViewLimited != limit {
		t.Error("want the original view limit in the media row")
	}
}

// sendPart has the network send a message of one part in the case's chat, a message part unless an event type is
// named. content and extra are the part's parsed and raw content.
func (b *bridged) sendPart(ctx context.Context, evtType event.Type,
	content func(uri id.ContentURIString) *event.MessageEventContent, extra map[string]any,
) error {
	uri, err := b.bridge.Matrix.GenerateContentURI(ctx, networkid.MediaID("media-1"))
	if err != nil {
		return err
	}
	if evtType.Type == "" {
		evtType = event.EventMessage
	}
	return b.send(&simplevent.PreConvertedMessage{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventMessage, alice, 1),
		ID: "m1", Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: evtType,
			Content: content(uri), Extra: extra}}}})
}

// readPart reads the media and the text of the case chat's one part, as this side wrote them.
func readPart(ctx context.Context, b *bridged) (*event.MessageEventContent, string, error) {
	got, err := b.read(ctx, dm)
	if err != nil {
		return nil, "", err
	}
	if len(got.parts) != 1 {
		return nil, "", errors.New("the chat holds no one part")
	}
	var content event.MessageEventContent
	if err := json.Unmarshal([]byte(got.parts[0].MediaJson), &content); err != nil {
		return nil, "", err
	}
	return &content, got.parts[0].Text, nil
}

// errPreviewed ends an observed inbox once its first update has come.
var errPreviewed = errors.New("previewed")

// readPreview reads the summary in the preview of the chat list's one chat, as its first update has it.
func readPreview(ctx context.Context, s *store.Store) (*corev1.MessageSummary, error) {
	var summary *corev1.MessageSummary
	err := s.ObserveInbox(ctx, &corev1.ObserveInboxRequest{}, nil, func(update *corev1.ObserveInboxResponse) error {
		if rows := update.GetRows(); len(rows) == 1 {
			summary = proto.CloneOf(rows[0].GetPreview().GetMessage().GetSummary())
		}
		return errPreviewed
	})
	if !errors.Is(err, errPreviewed) {
		return nil, err
	}
	if summary == nil {
		return nil, errors.New("the list holds no one chat with a message")
	}
	return summary, nil
}
