package whatsapp_test

import (
	"bytes"
	"encoding/json"
	"testing"
	"testing/synctest"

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

	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
)

// absentTarget is the phone-sends case's reply whose target the recording never holds: the reply alone tells what it
// quotes, as a reply whose target is older than the phone's history does.
const absentTarget = "00E4036F33ED57546E99BB3B35494857"

// The account's own number and LID, as its device knows them once paired.
var (
	ownPN  = types.NewJID("15550100001", types.DefaultUserServer)
	ownLID = types.NewJID("200000000000001", types.HiddenUserServer)
)

// findRecordedReply finds the phone-sends case's reply to the message whose id is target.
func findRecordedReply(t *testing.T, target string) *events.Message {
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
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

// findQuotedSender returns the user a recorded reply names as its target's sender: a contact, by their LID, as WhatsApp
// now names senders.
func findQuotedSender(t *testing.T, recorded *events.Message) networkid.UserID {
	participant, err := types.ParseJID(recorded.Message.GetExtendedTextMessage().GetContextInfo().GetParticipant())
	if err != nil || participant.Server != types.HiddenUserServer {
		t.Fatalf("the recorded reply names its target's sender %v (%v); want a LID", participant, err)
	}
	return waid.MakeUserID(participant)
}

// A WhatsApp reply converts with the copy of its target that it holds, as Matrix content, for bridgev2 to carry to
// the core with the target's sender, a contact named by their LID as the reply names them, so the core can draw the
// quote with no target. A text copy keeps its mentions,
// by the mentioned person's name. A media copy keeps its kind and caption, or its file name, never the media; an empty
// copy, which the bridge itself sent before upstream filled its quotes, and a kind with no simple form carry none.
func TestAReplyCarriesItsTargetsQuotedCopy(t *testing.T) {
	recorded := findRecordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	sender := findQuotedSender(t, recorded)
	mentioned := types.NewJID("15550100002", types.DefaultUserServer)
	for name, tc := range map[string]struct {
		quoted *waE2E.Message
		want   func(mentioned id.UserID) *event.MessageEventContent
	}{
		"text, as recorded": {quoted: quoted, want: func(id.UserID) *event.MessageEventContent {
			return &event.MessageEventContent{MsgType: event.MsgText, Body: quoted.GetConversation(),
				Mentions: &event.Mentions{}}
		}},
		"text that mentions someone": {
			quoted: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("hi @15550100002"),
				ContextInfo: &waE2E.ContextInfo{MentionedJID: []string{mentioned.String()}}}},
			want: func(user id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgText, Body: "hi Bob", Format: event.FormatHTML,
					FormattedBody: `hi <a href="` + user.URI().MatrixToURL() + `">Bob</a>`,
					Mentions:      &event.Mentions{UserIDs: []id.UserID{user}}}
			},
		},
		"a photo with a caption": {
			quoted: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String(quoted.GetConversation()),
				Mimetype: proto.String("image/jpeg"), JPEGThumbnail: []byte{0xff, 0xd8}}},
			want: func(id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgImage, Body: quoted.GetConversation(),
					FileName: "image.jpg", Info: &event.FileInfo{MimeType: "image/jpeg"}, Mentions: &event.Mentions{}}
			},
		},
		"a voice note": {
			quoted: &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(7),
				Mimetype: proto.String("audio/ogg; codecs=opus")}},
			want: func(id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgAudio, Body: "Voice message.ogg",
					FileName: "Voice message.ogg", Info: &event.FileInfo{MimeType: "audio/ogg; codecs=opus",
						Duration: 7000}, Mentions: &event.Mentions{},
					MSC1767Audio: &event.MSC1767Audio{Duration: 7000, Waveform: []int{}}, MSC3245Voice: &event.MSC3245Voice{}}
			},
		},
		"a captioned document, wrapped as WhatsApp sends one": {
			quoted: &waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
				DocumentMessage: &waE2E.DocumentMessage{Caption: proto.String(quoted.GetConversation()),
					FileName: proto.String("notes.pdf"), Mimetype: proto.String("application/pdf")}}}},
			want: func(id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgFile, Body: quoted.GetConversation(),
					FileName: "notes.pdf", Info: &event.FileInfo{MimeType: "application/pdf"}, Mentions: &event.Mentions{}}
			},
		},
		"an empty copy": {quoted: &waE2E.Message{Conversation: proto.String("")}},
		"a poll":        {quoted: &waE2E.Message{PollCreationMessage: &waE2E.PollCreationMessage{}}},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				r := convertReply(t, recorded, tc.quoted, "")
				ghost, err := r.bridge.GetGhostByID(t.Context(), waid.MakeUserID(mentioned))
				if err != nil {
					t.Fatal(err)
				}
				ghost.UpdateName(t.Context(), "Bob")
				converted := r.convert(t)
				switch {
				case converted.ReplyTo == nil || len(converted.Parts) != 1:
					t.Fatalf("converted %+v; want one part replying to its target", converted)
				case converted.ReplyToUser != sender:
					t.Errorf("the target's sender is %q; want %q, the contact the reply names", converted.ReplyToUser,
						sender)
				case tc.want == nil && converted.ReplyToQuote != nil:
					t.Errorf("carried %+v; want no copy", converted.ReplyToQuote)
				case tc.want == nil:
				case !compareJSON(t, converted.ReplyToQuote, tc.want(ghost.Intent.GetMXID())):
					t.Errorf("the copy is %+v; want %+v", converted.ReplyToQuote, tc.want(ghost.Intent.GetMXID()))
				}
			})
		})
	}
}

// A reply that quotes the user's own message, by their LID as WhatsApp now names its senders, names their account as
// the target's sender, which bridgev2 resolves to the user: the device knows its own LID's number from pairing.
func TestAQuoteOfTheUsersOwnMessageNamesTheirAccount(t *testing.T) {
	recorded := findRecordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	for name, participant := range map[string]types.JID{"by LID": ownLID, "by number": ownPN} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				converted := convertReply(t, recorded, quoted, participant.String()).convert(t)
				if want := waid.MakeUserLoginID(ownPN); converted.ReplyToLogin != want {
					t.Errorf("the target's account is %q; want %q, the user's", converted.ReplyToLogin, want)
				}
				if converted.ReplyToQuote == nil {
					t.Error("the reply carries no copy")
				}
			})
		})
	}
}

// compareJSON reports whether two contents encode alike, as the core reads them.
func compareJSON(t *testing.T, got, want *event.MessageEventContent) bool {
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

// reply is a recorded reply, with its quoted copy and participant as a case sets them, ready to convert by
// mautrix-whatsapp under bridgev2 and the core's Matrix side.
type reply struct {
	bridge  *bridgev2.Bridge
	convert func(t *testing.T) *bridgev2.ConvertedMessage
}

// convertReply is a recorded reply with quoted as the copy it carries and, unless empty, participant as its target's
// sender, on a device paired as the account ownPN and ownLID. Its convert fails t if bridgev2 or the connector logged
// an error.
func convertReply(t *testing.T, recorded *events.Message, quoted *waE2E.Message, participant string) reply {
	started := startBridge(t, phone.New(t))
	br, network := started.br, started.network
	// bridgev2's loops start in goroutines of their own; once each waits, Stop can end them.
	synctest.Wait()
	msg := proto.Clone(recorded.Message).(*waE2E.Message)
	contextInfo := msg.GetExtendedTextMessage().GetContextInfo()
	contextInfo.QuotedMessage = quoted
	if participant != "" {
		contextInfo.Participant = proto.String(participant)
	}
	device := network.DeviceStore.NewDevice()
	device.LIDs = network.DeviceStore.LIDMap
	device.ID, device.LID = &ownPN, ownLID
	convert := func(t *testing.T) *bridgev2.ConvertedMessage {
		ctx := t.Context()
		// The mapping pairing stores (whatsmeow's StoreLIDPNMapping).
		if err := device.LIDs.PutLIDMapping(ctx, ownLID, ownPN); err != nil {
			t.Fatal(err)
		}
		portal, err := br.GetPortalByKey(ctx, networkid.PortalKey{ID: waid.MakePortalID(recorded.Info.Chat)})
		if err != nil {
			t.Fatal(err)
		}
		converted := network.MsgConv.ToMatrix(ctx, portal, whatsmeow.NewClient(device, nil), br.Bot, msg, msg,
			&recorded.Info, false, false, nil)
		if errs := started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
		return converted
	}
	return reply{bridge: br.Bridge, convert: convert}
}
