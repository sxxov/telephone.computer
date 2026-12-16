package player_test

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"testing/synctest"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/harness/golden"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/harness/sink"
)

// user is the account a case's device is linked to when the case names none.
const user = "15550000001"

// The player serves phone-sends, line by line, to a linked bare whatsmeow client, and whatsmeow's own handlers dispatch
// each line's event: the phone's messages as pkmsg stanzas it encrypts under its own Signal identity, receipts as the
// server relays them, the push name a message's notify carries, the offline sync and each reconnect from the greeting,
// a keepalive timeout from a silent socket and a disconnect from a dropped one, and the client's own send acknowledged
// as recorded. Each dispatched event equals its line, but for the fields Compare leaves out, and the matrix the events
// reach prints exactly the approved golden, at the pace Dispatched keeps.
func TestThePlayerServesPhoneSendsThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "phone-sends")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the player reported %q", reported)
			}
		}()
		server := phone.New(checked)
		account := findFirstMessage(t, entries).Info
		client := server.LinkDeviceWithLID(account.RecipientAlt.User, phone.FindRecordedCompanion(t, entries))
		served := &phoneSends{t: t, server: server, client: client, seen: phone.WatchDispatched(client),
			matrix: &matrix{aliases: map[string]string{}}}
		for _, entry := range entries {
			served.serve(entry)
		}
		for _, extra := range served.seen.TakeRest() {
			t.Errorf("the client dispatched a %T no line records", extra)
		}
		lid := client.Store.GetLID()
		if lid.ToNonAD() != account.Sender || lid.Device != client.Store.GetJID().Device {
			t.Errorf("the companion's LID is %s, want the account's %s", lid, account.Sender)
		}
		golden.Check(t, "../../networks/whatsapp/testdata/phone-sends/sink.golden", []byte(served.matrix.out.String()))
	})
}

// The connector handles the recorded history notices itself, so Whatsmeow must dispatch them intact.
func TestThePlayerDispatchesPairingHistoryMessagesThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the player reported %q", reported)
			}
		}()
		server := phone.New(checked)
		account := findFirstMessage(t, entries).Info.Sender
		client := server.LinkDeviceWithLID(user, player.MakeCompanionLID(account))
		client.ManualHistorySyncDownload = true
		seen := phone.WatchDispatched(client)
		for _, entry := range entries {
			switch line := entry.Decoded.(type) {
			case *events.Connected:
				if err := client.Connect(); err != nil {
					t.Fatal(err)
				}
			case *events.OfflineSyncCompleted:
			case *events.Message:
				if line.Message.GetProtocolMessage().GetAppStateSyncKeyShare() != nil {
					continue
				}
				if err := server.ServePhoneMessage(client.Store.GetJID(), line); err != nil {
					t.Fatalf("line %d: %v", entry.Seq, err)
				}
			case *events.HistorySync, *events.AppStateSyncComplete:
				continue
			default:
				t.Fatalf("line %d: the player cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
			}
			event, err := seen.Take(entry.Decoded)
			if err != nil {
				t.Fatalf("line %d: %v", entry.Seq, err)
			}
			if err := phone.CompareDispatched(event, entry.Decoded); err != nil {
				t.Errorf("line %d: %v", entry.Seq, err)
			}
		}
		for _, extra := range seen.TakeRest() {
			t.Errorf("the client dispatched a %T no pairing history message records", extra)
		}
	})
}

// findFirstMessage is the case's first Message line, the account's own, which names its phone number and LID.
func findFirstMessage(t *testing.T, entries []replay.RecordingEntry) *events.Message {
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok {
			return message
		}
	}
	t.Fatal("the case holds no *events.Message line")
	return nil
}

// phoneSends serves a case's lines to one client and takes the event each one makes it dispatch.
type phoneSends struct {
	t         *testing.T
	server    *phone.Server
	client    *whatsmeow.Client
	seen      *phone.Dispatched
	connected bool
	matrix    *matrix
}

// serve has the player do what makes the client dispatch entry's event, then takes that event. A kind it cannot serve
// fails, named.
func (p *phoneSends) serve(entry replay.RecordingEntry) {
	to := p.client.Store.GetJID()
	var err error
	switch line := entry.Decoded.(type) {
	case *events.Connected:
		// The first connects; each later one is the client's own reconnect, greeted as any login is.
		if !p.connected {
			p.connected, err = true, p.client.Connect()
		}
	case *events.OfflineSyncCompleted, *events.PushName:
		// The greeting before it ends with the offline sync; its message's notify carries the push name.
	case *events.Receipt:
		err = p.server.ServeReceipt(to, line)
	case *events.Message:
		err = p.server.ServePhoneMessage(to, line)
	case *events.KeepAliveTimeout:
		// The keepalive interval is random, so the socket stays silent until the client has timed out that often.
		p.server.Silence()
	case *events.Disconnected:
		p.server.SetOffline(true)
		p.take(entry)
		p.server.SetOffline(false)
		return
	case *replay.SendResult:
		p.send(entry, line)
		return
	default:
		p.t.Fatalf("line %d: the player cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
	}
	if err != nil {
		p.t.Fatalf("line %d (%s): %v", entry.Seq, entry.Type, err)
	}
	p.take(entry)
}

// take takes the event the client dispatched for entry, checks it equals the line, and hands it to the matrix.
func (p *phoneSends) take(entry replay.RecordingEntry) {
	event, err := p.seen.Take(entry.Decoded)
	if err != nil {
		p.t.Fatalf("line %d: %v", entry.Seq, err)
	}
	if err := phone.CompareDispatched(event, entry.Decoded); err != nil {
		p.t.Errorf("line %d: %v", entry.Seq, err)
	}
	p.matrix.record(event)
}

// send has the client send the line's message as it did, with the line's ID, and the player acknowledge it as it was;
// the client's response equals the line's, and the account's phone opens the message it was sent. The recorded message
// secret is key material, so it is not sent: whatsmeow makes the message's keys itself.
func (p *phoneSends) send(entry replay.RecordingEntry, line *replay.SendResult) {
	message := proto.CloneOf(line.Message)
	if context := message.GetMessageContextInfo(); context != nil {
		context.MessageSecret = nil
	}
	p.server.AnswerSend(line.Response.Timestamp)
	got, err := p.client.SendMessage(p.t.Context(), line.To, message,
		whatsmeow.SendRequestExtra{ID: line.Response.ID})
	if (err == nil) != (line.Error == "") {
		p.t.Fatalf("line %d: the send failed with %v, want %q", entry.Seq, err, line.Error)
	}
	if sent := p.server.ListSends(); len(sent) != 1 || sent[0].ID != line.Response.ID || sent[0].To != line.To ||
		!proto.Equal(sent[0].Message, message) {
		p.t.Errorf("line %d: the account's phone took %+v; want the line's message, sent to %s", entry.Seq, sent,
			line.To)
	}
	got.Timestamp, got.DebugTimings = got.Timestamp.UTC(), whatsmeow.MessageDebugTimings{}
	want := line.Response
	want.Timestamp, want.DebugTimings = want.Timestamp.UTC(), whatsmeow.MessageDebugTimings{}
	if !reflect.DeepEqual(got, want) {
		p.t.Errorf("line %d: the send's response is %+v, want %+v", entry.Seq, got, want)
	}
}

// matrix stands in for the Matrix side: one line per event it is handed, with the shape a product row takes from it.
// Accounts are aliases in order of appearance and text is its length in runes, so the golden holds no content, id,
// number, name or time: only structure (devices, servers, receipt and media types, counts).
type matrix struct {
	out     strings.Builder
	aliases map[string]string
}

func (s *matrix) record(evt any) {
	fmt.Fprintf(&s.out, "%T", evt)
	switch evt := evt.(type) {
	case *events.Message:
		info := evt.Info
		text := evt.Message.GetConversation() + evt.Message.GetExtendedTextMessage().GetText()
		fmt.Fprintf(&s.out, " chat=%s sender=%s from_me=%t group=%t type=%s media=%q text=%d", s.mask(info.Chat),
			s.mask(info.Sender), info.IsFromMe, info.IsGroup, info.Type, info.MediaType, utf8.RuneCountInString(text))
	case *events.Receipt:
		fmt.Fprintf(&s.out, " chat=%s sender=%s from_me=%t type=%q ids=%d", s.mask(evt.Chat), s.mask(evt.Sender),
			evt.IsFromMe, evt.Type, len(evt.MessageIDs))
	case *events.PushName:
		fmt.Fprintf(&s.out, " account=%s name=%d", s.mask(evt.JID), utf8.RuneCountInString(evt.NewPushName))
	case *events.OfflineSyncCompleted:
		fmt.Fprintf(&s.out, " count=%d", evt.Count)
	case *events.KeepAliveTimeout:
		fmt.Fprintf(&s.out, " errors=%d", evt.ErrorCount)
	}
	s.out.WriteString("\n")
}

// mask names an account by the order it first appeared in, keeping its server and device: a1@lid, a2:3@s.whatsapp.net.
func (s *matrix) mask(jid types.JID) string {
	if jid.IsEmpty() {
		return "none"
	}
	name, ok := s.aliases[jid.User]
	if !ok {
		name = fmt.Sprintf("a%d", len(s.aliases)+1)
		s.aliases[jid.User] = name
	}
	if jid.Device != 0 {
		name += fmt.Sprintf(":%d", jid.Device)
	}
	return name + "@" + jid.Server
}
