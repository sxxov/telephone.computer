package bridge

import (
	"context"
	"errors"
	"testing"

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/sqlitetest"
)

// previewCases are a part each, as mautrix's connectors convert one (mautrix-whatsapp's msgconv, v0.2609.0), and
// the kind, length and text of the chat list's preview of it once this side has written it. uri names the part's
// media.
var previewCases = map[string]struct {
	evtType event.Type
	content func(uri id.ContentURIString) *event.MessageEventContent
	want    *corev1.MessageSummary
}{
	"a photo with its caption": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, Body: "look", FileName: "image.jpg", URL: uri,
			Info: &event.FileInfo{MimeType: "image/jpeg"}}
	}, want: &corev1.MessageSummary{Text: "look", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO}},
	"a video": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, Body: "video.mp4", FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 9000}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VIDEO}},
	"a voice note with its length": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgAudio, Body: "Voice message.ogg",
			FileName: "Voice message.ogg", URL: uri, Info: &event.FileInfo{MimeType: "audio/ogg", Duration: 7000},
			MSC1767Audio: &event.MSC1767Audio{Duration: 7000}, MSC3245Voice: &event.MSC3245Voice{}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE, DurationMs: 7000}},
	"an audio file": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgAudio, Body: "audio.mp3", FileName: "audio.mp3", URL: uri,
			Info: &event.FileInfo{MimeType: "audio/mpeg", Duration: 200000}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_AUDIO}},
	"a document by its file name": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, Body: "Q3 report.pdf", FileName: "Q3 report.pdf",
			URL: uri, Info: &event.FileInfo{MimeType: "application/pdf"}}
	}, want: &corev1.MessageSummary{Text: "Q3 report.pdf", MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a contact card by its contact's name": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, Body: "Siti Nur.vcf", FileName: "Siti Nur.vcf",
			URL: uri, Info: &event.FileInfo{MimeType: "text/vcard"}}
	}, want: &corev1.MessageSummary{Text: "Siti Nur", MediaKind: corev1.MediaKind_MEDIA_KIND_CONTACT}},
	"a sticker": {evtType: event.EventSticker, content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{Body: "sticker.webp", FileName: "sticker.webp", URL: uri,
			Info: &event.FileInfo{MimeType: "image/webp"}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_STICKER}},
	"a location": {content: func(id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgLocation, GeoURI: "geo:3.15790,101.71200",
			Body: "Location: KLCC\nKuala Lumpur\nhttps://maps.google.com/?q=3.15790,101.71200"}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_LOCATION}},
}

func TestEachMediaPartThisSideWritesPreviewsInTheListAsItsKind(t *testing.T) {
	t.Parallel()
	for name, tc := range previewCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t), &network{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			uri, err := b.bridge.Matrix.GenerateContentURI(t.Context(), networkid.MediaID("media-1"))
			if err != nil {
				t.Fatal(err)
			}
			evtType := tc.evtType
			if evtType.Type == "" {
				evtType = event.EventMessage
			}
			if err := b.send(&simplevent.PreConvertedMessage{EventMeta: in(dm, bridgev2.RemoteEventMessage, alice, 1),
				ID: "m1", Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: evtType,
					Content: tc.content(uri)}}}}); err != nil {
				t.Fatal(err)
			}
			got, err := previewOf(t.Context(), b.store)
			if err != nil {
				t.Fatal(err)
			}
			if got.MediaKind != tc.want.MediaKind || got.DurationMs != tc.want.DurationMs || got.Text != tc.want.Text {
				t.Errorf("the preview %v, want the kind, length and text of %v", got, tc.want)
			}
		})
	}
}

// errPreviewed ends an observed inbox once its first update has come.
var errPreviewed = errors.New("previewed")

// previewOf is the summary in the preview of the chat list's one chat, as its first update has it.
func previewOf(ctx context.Context, s *store.Store) (*corev1.MessageSummary, error) {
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
