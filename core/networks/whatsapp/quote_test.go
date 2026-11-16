package whatsapp_test

import (
	"bytes"
	"encoding/json"
	"testing"
	"testing/synctest"

	"go.mau.fi/mautrix-whatsapp/pkg/msgconv"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp/whatsapptest"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/replaytest"
)

// absentTarget is the phone-sends case's reply whose target the recording never holds: the reply alone tells what it
// quotes, as a reply whose target is older than the phone's history does.
const absentTarget = "00E4036F33ED57546E99BB3B35494857"

// recordedReply is the phone-sends case's reply to the message whose id is target.
func recordedReply(t *testing.T, target string) *events.Message {
	entries, err := replay.ReadRecording(bytes.NewReader(replaytest.Case(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		msg, ok := entry.Decoded.(*events.Message)
		if ok && msg.Message.GetExtendedTextMessage().GetContextInfo().GetStanzaID() == target {
			return msg
		}
	}
	t.Fatalf("the phone-sends case holds no reply to %s", target)
	return nil
}

// A WhatsApp reply's converted part carries the copy of its target that the reply holds, the sender as the ghost the
// target's own sender is and the content as Matrix content, so the core can draw the quote with no target. A media
// copy keeps its kind and caption, or its file name, never the media; an empty copy, which the bridge itself sent
// before upstream filled its quotes, and a kind with no simple form carry none.
func TestAReplyCarriesItsTargetsQuotedCopy(t *testing.T) {
	if msgconv.ReplyQuoteKey != bridge.QuoteKey {
		t.Fatalf("the connector carries the copy under %q; the core reads it under %q", msgconv.ReplyQuoteKey,
			bridge.QuoteKey)
	}
	recorded := recordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	for name, tc := range map[string]struct {
		quoted *waE2E.Message
		want   *event.MessageEventContent
	}{
		"text, as recorded": {
			quoted: quoted,
			want:   &event.MessageEventContent{MsgType: event.MsgText, Body: quoted.GetConversation()},
		},
		"a photo with a caption": {
			quoted: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String(quoted.GetConversation()),
				Mimetype: proto.String("image/jpeg"), JPEGThumbnail: []byte{0xff, 0xd8}}},
			want: &event.MessageEventContent{MsgType: event.MsgImage, Body: quoted.GetConversation(),
				FileName: "image.jpg", Info: &event.FileInfo{MimeType: "image/jpeg"}},
		},
		"a voice note": {
			quoted: &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(7),
				Mimetype: proto.String("audio/ogg; codecs=opus")}},
			want: &event.MessageEventContent{MsgType: event.MsgAudio, Body: "Voice message.ogg",
				FileName: "Voice message.ogg", Info: &event.FileInfo{MimeType: "audio/ogg; codecs=opus", Duration: 7000},
				MSC1767Audio: &event.MSC1767Audio{Duration: 7000, Waveform: []int{}}, MSC3245Voice: &event.MSC3245Voice{}},
		},
		"a captioned document, wrapped as WhatsApp sends one": {
			quoted: &waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
				DocumentMessage: &waE2E.DocumentMessage{Caption: proto.String(quoted.GetConversation()),
					FileName: proto.String("notes.pdf"), Mimetype: proto.String("application/pdf")}}}},
			want: &event.MessageEventContent{MsgType: event.MsgFile, Body: quoted.GetConversation(),
				FileName: "notes.pdf", Info: &event.FileInfo{MimeType: "application/pdf"}},
		},
		"an empty copy": {quoted: &waE2E.Message{Conversation: proto.String("")}},
		"a poll":        {quoted: &waE2E.Message{PollCreationMessage: &waE2E.PollCreationMessage{}}},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				converted, sender := convertReply(t, recorded, tc.quoted)
				if converted.ReplyTo == nil || len(converted.Parts) != 1 {
					t.Fatalf("converted %+v; want one part replying to its target", converted)
				}
				got, carried := converted.Parts[0].Extra[msgconv.ReplyQuoteKey].(*msgconv.ReplyQuote)
				if tc.want == nil {
					if carried {
						t.Errorf("carried %+v; want no copy", got)
					}
					return
				}
				switch {
				case !carried:
					t.Errorf("extra %+v; want the quoted copy", converted.Parts[0].Extra)
				case got.Sender != sender:
					t.Errorf("the copy's sender is %s; want %s, the target's sender's ghost", got.Sender, sender)
				case !equalJSON(t, got.Content, tc.want):
					t.Errorf("the copy is %+v; want %+v", got.Content, tc.want)
				}
			})
		})
	}
}

// equalJSON reports whether two contents encode alike, as the core reads them.
func equalJSON(t *testing.T, got, want *event.MessageEventContent) bool {
	g, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	w, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	return bytes.Equal(g, w)
}

// convertReply is a recorded reply with quoted as the copy it carries, converted by mautrix-whatsapp under bridgev2 and
// the core's Matrix side, and the ghost of the copy's sender, the reply's participant. It fails t if either logged an
// error.
func convertReply(t *testing.T, recorded *events.Message, quoted *waE2E.Message) (*bridgev2.ConvertedMessage,
	id.UserID,
) {
	br, network, logged := startBridge(t, whatsapptest.New(t))
	// bridgev2's loops start in goroutines of their own; once each waits, Stop can end them.
	synctest.Wait()
	reply := proto.Clone(recorded.Message).(*waE2E.Message)
	reply.GetExtendedTextMessage().GetContextInfo().QuotedMessage = quoted
	ctx := t.Context()
	portal, err := br.GetPortalByKey(ctx, networkid.PortalKey{ID: waid.MakePortalID(recorded.Info.Chat)})
	if err != nil {
		t.Fatal(err)
	}
	// A device never paired, which knows no LID's number, as the account's own store may not.
	device := network.DeviceStore.NewDevice()
	device.LIDs = network.DeviceStore.LIDMap
	converted := network.MsgConv.ToMatrix(ctx, portal, whatsmeow.NewClient(device, nil), br.Bot, reply, reply,
		&recorded.Info, false, false, nil)
	participant, err := types.ParseJID(reply.GetExtendedTextMessage().GetContextInfo().GetParticipant())
	if err != nil {
		t.Fatal(err)
	}
	if errs := logged.String(); errs != "" {
		t.Errorf("bridgev2 or the connector logged errors: %s", errs)
	}
	return converted, br.Matrix.GhostIntent(waid.MakeUserID(participant)).GetMXID()
}
