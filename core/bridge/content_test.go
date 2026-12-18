package bridge

import (
	"strings"
	"testing"

	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

// A forwarded message, which mautrix-whatsapp wraps whole in MSC4553 under a header of upstream's, makes the row the
// message itself makes, under the "↷ Forwarded" notice the row has kept since before the wrap: a text or a caption
// below it, and media with no caption with the notice for its text, its media and a voice note's length kept. A text
// too long for upstream's header keeps its words, and a location keeps its place and no notice, as upstream adds none.
func TestAForwardedMessagesRowIsTheMessageUnderTheForwardedNotice(t *testing.T) {
	t.Parallel()
	const notice = `<p><em>↷ Forwarded</em></p>`
	photo := id.ContentURIString("mxc://telephone.invalid/photo")
	long := strings.Repeat("a long text ", 2000)
	for name, tc := range map[string]struct {
		original *event.MessageEventContent
		// want is the message's content as mautrix-whatsapp marked a forward before it wrapped one.
		want *event.MessageEventContent
	}{
		"a text": {
			original: &event.MessageEventContent{MsgType: event.MsgText, Body: "hi *there*", Format: event.FormatHTML,
				FormattedBody: "hi <b>there</b>"},
			want: &event.MessageEventContent{MsgType: event.MsgText, Body: "↷ Forwarded\n\nhi *there*",
				Format: event.FormatHTML, FormattedBody: notice + "hi <b>there</b>"},
		},
		"a text too long for upstream's header": {
			original: &event.MessageEventContent{MsgType: event.MsgText, Body: long},
			want: &event.MessageEventContent{MsgType: event.MsgText, Body: "↷ Forwarded\n\n" + long,
				Format: event.FormatHTML, FormattedBody: notice + event.TextToHTML(long)},
		},
		"a photo with a caption": {
			original: &event.MessageEventContent{MsgType: event.MsgImage, Body: "look", FileName: "photo.jpg",
				URL: photo, Info: &event.FileInfo{MimeType: "image/jpeg", Width: 8, Height: 8}},
			want: &event.MessageEventContent{MsgType: event.MsgImage, Body: "↷ Forwarded\n\nlook", FileName: "photo.jpg",
				Format: event.FormatHTML, FormattedBody: notice + "look", URL: photo,
				Info: &event.FileInfo{MimeType: "image/jpeg", Width: 8, Height: 8}},
		},
		"a photo with no caption": {
			original: &event.MessageEventContent{MsgType: event.MsgImage, Body: "photo.jpg", URL: photo,
				Info: &event.FileInfo{MimeType: "image/jpeg"}},
			want: &event.MessageEventContent{MsgType: event.MsgImage, Body: "↷ Forwarded", FileName: "photo.jpg",
				Format: event.FormatHTML, FormattedBody: notice, URL: photo, Info: &event.FileInfo{MimeType: "image/jpeg"}},
		},
		"a voice note": {
			original: &event.MessageEventContent{MsgType: event.MsgAudio, Body: "Voice message.ogg",
				FileName: "Voice message.ogg", URL: photo, Info: &event.FileInfo{MimeType: "audio/ogg", Duration: 7000},
				MSC1767Audio: &event.MSC1767Audio{Duration: 7000, Waveform: []int{1, 2}},
				MSC3245Voice: &event.MSC3245Voice{}},
			want: &event.MessageEventContent{MsgType: event.MsgAudio, Body: "↷ Forwarded", FileName: "Voice message.ogg",
				Format: event.FormatHTML, FormattedBody: notice, URL: photo,
				Info:         &event.FileInfo{MimeType: "audio/ogg", Duration: 7000},
				MSC1767Audio: &event.MSC1767Audio{Duration: 7000, Waveform: []int{1, 2}},
				MSC3245Voice: &event.MSC3245Voice{}},
		},
		"a location": {
			original: &event.MessageEventContent{MsgType: event.MsgLocation, Body: "Location: 52.37, 4.89",
				GeoURI: "geo:52.37,4.89"},
			want: &event.MessageEventContent{MsgType: event.MsgLocation, Body: "Location: 52.37, 4.89",
				GeoURI: "geo:52.37,4.89"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			wrapped := (&event.Event{Type: event.EventMessage, Content: event.Content{Parsed: tc.original}}).
				ToForward().WrapInContent()
			got, err := buildContent(wrapped, nil)
			if err != nil {
				t.Fatal(err)
			}
			want, err := buildContent(tc.want, nil)
			if err != nil {
				t.Fatal(err)
			}
			if got != want {
				t.Errorf("the forwarded message's row is %+v; want %+v", got, want)
			}
		})
	}
}
