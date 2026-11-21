package whatsapptest

import (
	"bytes"
	"cmp"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/replay"
	"telephone.computer/core/replay/replaytest"
	"telephone.computer/shared/goldentest"
	"telephone.computer/shared/logtest"
)

// The fake serves phone-sends, line by line, to a linked bare whatsmeow client, and whatsmeow's own handlers dispatch
// each line's event: the phone's messages as pkmsg stanzas it encrypts under its own Signal identity, receipts as the
// server relays them, the push name a message's notify carries, the offline sync and each reconnect from the greeting,
// a keepalive timeout from a silent socket and a disconnect from a dropped one, and the client's own send acknowledged
// as recorded. Each dispatched event equals its line, but for the fields lineFields leaves out, and the sink the
// events reach prints exactly the approved golden. Each line is served only once the client has dispatched the last
// and the bubble has settled; fake time runs only while the client must wait out a keepalive or a reconnect.
func TestTheFakeServesPhoneSendsThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	entries := recordedCase(t, "phone-sends")
	synctest.Test(t, func(t *testing.T) {
		checked := &logtest.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := New(checked)
		account := firstMessage(t, entries).Info
		client := server.LinkedWithLID(account.RecipientAlt.User, recordedCompanion(t, entries))
		served := &phoneSends{t: t, server: server, client: client, seen: dispatched(client),
			sink: &sink{aliases: map[string]string{}}}
		for _, entry := range entries {
			served.serve(entry)
		}
		synctest.Wait()
		for range len(served.seen) {
			served.pending = append(served.pending, <-served.seen)
		}
		for _, extra := range served.pending {
			t.Errorf("the client dispatched a %T no line records", extra)
		}
		lid := client.Store.GetLID()
		if lid.ToNonAD() != account.Sender || lid.Device != client.Store.GetJID().Device {
			t.Errorf("the companion's LID is %s, want the account's %s", lid, account.Sender)
		}
		goldentest.Check(t, "../testdata/phone-sends/sink.golden", []byte(served.sink.out.String()))
	})
}

// recordedCase is the named seed case's lines.
func recordedCase(t *testing.T, name string) []replay.Entry {
	entries, err := replay.ReadRecording(bytes.NewReader(replaytest.Case(t, "whatsapp", name)))
	if err != nil {
		t.Fatal(err)
	}
	return entries
}

// firstMessage is the case's first Message line, the account's own, which names its phone number and LID.
func firstMessage(t *testing.T, entries []replay.Entry) *events.Message {
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok {
			return message
		}
	}
	t.Fatal("the case holds no *events.Message line")
	return nil
}

// recordedCompanion is the recording client's own LID, with its device, as the case's first send names it.
func recordedCompanion(t *testing.T, entries []replay.Entry) types.JID {
	for _, entry := range entries {
		if send, ok := entry.Decoded.(*replay.SendResult); ok && send.Response.Sender.Server == types.HiddenUserServer {
			return send.Response.Sender
		}
	}
	t.Fatal("the case holds no send by the client's LID")
	return types.EmptyJID
}

// phoneSends serves a case's lines to one client and takes the event each one makes it dispatch.
type phoneSends struct {
	t         *testing.T
	server    *Server
	client    *whatsmeow.Client
	seen      <-chan any
	pending   []any // dispatched, not yet taken by a line
	connected bool
	sink      *sink
}

// serve has the fake do what makes the client dispatch entry's event, then takes that event. A kind it cannot serve
// fails, named.
func (p *phoneSends) serve(entry replay.Entry) {
	p.t.Helper()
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
		p.t.Fatalf("line %d: the fake cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
	}
	if err != nil {
		p.t.Fatalf("line %d (%s): %v", entry.Seq, entry.Type, err)
	}
	p.take(entry)
}

// waitFor is how long, in the bubble's fake time, a line that waits on the client's own timers waits for its event:
// a keepalive's longest interval and its deadline, longer than any reconnect's first back-off.
var waitFor = whatsmeow.KeepAliveIntervalMax + whatsmeow.KeepAliveResponseDeadline

// take takes the first dispatched event of entry's type, checks it equals the line, and hands it to the sink. Events
// whatsmeow dispatches from goroutines of their own (a push name, a disconnect, a keepalive timeout) are taken in the
// recording's order, whichever came first. Only a reconnect and a keepalive timeout let fake time run for theirs.
func (p *phoneSends) take(entry replay.Entry) {
	p.t.Helper()
	synctest.Wait()
	for range len(p.seen) {
		p.pending = append(p.pending, <-p.seen)
	}
	want := reflect.TypeOf(entry.Decoded)
	for {
		for i, event := range p.pending {
			if reflect.TypeOf(event) == want {
				p.pending = append(p.pending[:i], p.pending[i+1:]...)
				p.check(entry, event)
				p.sink.handle(event)
				return
			}
		}
		switch entry.Decoded.(type) {
		case *events.Connected, *events.KeepAliveTimeout:
		default:
			p.t.Fatalf("line %d: the client dispatched no %s", entry.Seq, entry.Type)
		}
		select {
		case event := <-p.seen:
			p.pending = append(p.pending, event)
		case <-time.After(waitFor):
			p.t.Fatalf("line %d: the client dispatched no %s in %s", entry.Seq, entry.Type, waitFor)
		}
	}
}

// send has the client send the line's message as it did, with the line's ID, and the fake acknowledge it as it was;
// the client's response equals the line's. The recorded message secret is key material, so it is not sent: whatsmeow
// makes the message's keys itself.
func (p *phoneSends) send(entry replay.Entry, line *replay.SendResult) {
	p.t.Helper()
	message := proto.CloneOf(line.Message)
	if context := message.GetMessageContextInfo(); context != nil {
		context.MessageSecret = nil
	}
	p.server.AnswerSend(line.Response)
	got, err := p.client.SendMessage(p.t.Context(), line.To, message,
		whatsmeow.SendRequestExtra{ID: line.Response.ID})
	if (err == nil) != (line.Error == "") {
		p.t.Fatalf("line %d: the send failed with %v, want %q", entry.Seq, err, line.Error)
	}
	got.Timestamp, got.DebugTimings = got.Timestamp.UTC(), whatsmeow.MessageDebugTimings{}
	want := line.Response
	want.Timestamp, want.DebugTimings = want.Timestamp.UTC(), whatsmeow.MessageDebugTimings{}
	if !reflect.DeepEqual(got, want) {
		p.t.Errorf("line %d: the send's response is %+v, want %+v", entry.Seq, got, want)
	}
}

// check fails the test unless event equals entry's line field for field, but for the fields lineFields leaves out.
func (p *phoneSends) check(entry replay.Entry, event any) {
	p.t.Helper()
	// The recording predates StanzaTag. The fake serves these lines as ordinary message stanzas.
	got, want := lineFields(event, ""), lineFields(entry.Decoded, "message")
	if message, ok := event.(*events.Message); ok {
		recorded := entry.Decoded.(*events.Message)
		if !proto.Equal(recorded.Message, message.Message) || !proto.Equal(recorded.RawMessage, message.RawMessage) ||
			!proto.Equal(recorded.SourceWebMsg, message.SourceWebMsg) {
			p.t.Errorf("line %d: dispatched protobufs differ\n got %v\nwant %v", entry.Seq, message.RawMessage,
				recorded.RawMessage)
		}
	}
	if !reflect.DeepEqual(got, want) {
		p.t.Errorf("line %d: dispatched %+v, want %+v", entry.Seq, got, want)
	}
}

// lineFields is a copy of event with the fields its comparison leaves out zeroed, and its times in UTC: the same
// instant, which a line decodes in UTC and a stanza's Unix time in the local zone. Left out:
//   - a Message's protobufs, which check compares as protobufs;
//   - a KeepAliveTimeout's LastSuccess, when the client last heard a keepalive's answer by its own clock, which runs
//     on the bubble's fake time from 2000, not the recording's.
func lineFields(event any, fallbackStanzaTag string) any {
	messageInfo := func(info types.MessageInfo) types.MessageInfo {
		info.Timestamp = info.Timestamp.UTC()
		info.StanzaTag = cmp.Or(info.StanzaTag, fallbackStanzaTag)
		return info
	}
	switch event := event.(type) {
	case *events.Message:
		copied := *event
		copied.Message, copied.RawMessage, copied.SourceWebMsg = nil, nil, nil
		copied.Info = messageInfo(copied.Info)
		return copied
	case *events.Receipt:
		copied := *event
		copied.Timestamp = copied.Timestamp.UTC()
		return copied
	case *events.PushName:
		copied, info := *event, messageInfo(*event.Message)
		copied.Message = &info
		return copied
	case *events.KeepAliveTimeout:
		return events.KeepAliveTimeout{ErrorCount: event.ErrorCount}
	}
	return event
}

// sink stands in for the Matrix side: one line per event it is handed, with the shape a product row takes from it.
// Accounts are aliases in order of appearance and text is its length in runes, so the golden holds no content, id,
// number, name or time: only structure (devices, servers, receipt and media types, counts).
type sink struct {
	out     strings.Builder
	aliases map[string]string
}

func (s *sink) handle(evt any) {
	fmt.Fprintf(&s.out, "%T", evt)
	switch evt := evt.(type) {
	case *events.Message:
		info := evt.Info
		text := evt.Message.GetConversation() + evt.Message.GetExtendedTextMessage().GetText()
		fmt.Fprintf(&s.out, " chat=%s sender=%s from_me=%t group=%t type=%s media=%q text=%d", s.alias(info.Chat),
			s.alias(info.Sender), info.IsFromMe, info.IsGroup, info.Type, info.MediaType, utf8.RuneCountInString(text))
	case *events.Receipt:
		fmt.Fprintf(&s.out, " chat=%s sender=%s from_me=%t type=%q ids=%d", s.alias(evt.Chat), s.alias(evt.Sender),
			evt.IsFromMe, evt.Type, len(evt.MessageIDs))
	case *events.PushName:
		fmt.Fprintf(&s.out, " account=%s name=%d", s.alias(evt.JID), utf8.RuneCountInString(evt.NewPushName))
	case *events.OfflineSyncCompleted:
		fmt.Fprintf(&s.out, " count=%d", evt.Count)
	case *events.KeepAliveTimeout:
		fmt.Fprintf(&s.out, " errors=%d", evt.ErrorCount)
	}
	s.out.WriteString("\n")
}

// alias names an account by the order it first appeared in, keeping its server and device: a1@lid, a2:3@s.whatsapp.net.
func (s *sink) alias(jid types.JID) string {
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
