package whatsapptest

import (
	"bytes"
	"reflect"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/replay"
	"telephone.computer/core/replay/replaytest"
	"telephone.computer/shared/logtest"
)

// The account's phone sends each Message line of phone-sends as a pkmsg stanza it builds and encrypts under its own
// Signal identity, to the companion's signed prekey, and whatsmeow's own handlers decrypt and dispatch it. Each line
// is served only once the client has dispatched the last and the bubble has settled.
func TestTheFakePhoneSendsRecordedMessagesThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	messages := recordedPhoneMessages(t, "phone-sends")
	synctest.Test(t, func(t *testing.T) {
		checked := &logtest.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := New(checked)
		account := messages[0].Info
		client := server.LinkedWithLID(account.RecipientAlt.User, account.Sender.User)
		seen := dispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		next[*events.Connected](seen)
		for _, want := range messages {
			if err := server.ServePhoneMessage(client.Store.GetJID(), want); err != nil {
				t.Fatalf("%s (%s): %v", want.Info.ID, want.Info.Type, err)
			}
			synctest.Wait()
			checkPhoneMessage(t, seen, want)
		}
		lid := client.Store.GetLID()
		if lid.ToNonAD() != account.Sender || lid.Device != client.Store.GetJID().Device {
			t.Errorf("the companion's LID is %s, want the account's %s", lid, account.Sender)
		}
	})
}

// recordedPhoneMessages is the case's Message lines. This test serves only those: the case's other kinds are named
// here, and any kind not named fails.
func recordedPhoneMessages(t *testing.T, name string) []*events.Message {
	entries, err := replay.ReadRecording(bytes.NewReader(replaytest.Case(t, "whatsapp", name)))
	if err != nil {
		t.Fatal(err)
	}
	var messages []*events.Message
	for _, entry := range entries {
		switch event := entry.Decoded.(type) {
		case *events.Message:
			messages = append(messages, event)
		case *events.Connected, *events.OfflineSyncCompleted, *events.Receipt, *events.PushName,
			*events.KeepAliveTimeout, *events.Disconnected, *replay.SendResult:
		default:
			t.Fatalf("line %d: the fake cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
		}
	}
	if len(messages) != 5 {
		t.Fatalf("read %d *events.Message lines, want 5", len(messages))
	}
	return messages
}

// checkPhoneMessage takes what the client dispatched for want's stanza: one *events.Message, equal to want field for
// field. No field is left out: the stanza carries every one the client reads into the event.
func checkPhoneMessage(t *testing.T, seen <-chan any, want *events.Message) {
	var got *events.Message
	for range len(seen) {
		switch event := (<-seen).(type) {
		case *events.Message:
			if got != nil {
				t.Fatalf("%s (%s): dispatched twice", want.Info.ID, want.Info.Type)
			}
			got = event
		case *events.UndecryptableMessage:
			t.Fatalf("%s (%s): dispatched %T", want.Info.ID, want.Info.Type, event)
		}
	}
	if got == nil {
		t.Fatalf("%s (%s): nothing dispatched", want.Info.ID, want.Info.Type)
	}
	if !proto.Equal(want.Message, got.Message) || !proto.Equal(want.RawMessage, got.RawMessage) ||
		!proto.Equal(want.SourceWebMsg, got.SourceWebMsg) {
		t.Errorf("%s (%s): dispatched protobufs differ\n got %v\nwant %v", want.Info.ID, want.Info.Type,
			got.RawMessage, want.RawMessage)
	}
	actual, recorded := *got, *want
	actual.Message, actual.RawMessage, actual.SourceWebMsg = nil, nil, nil
	recorded.Message, recorded.RawMessage, recorded.SourceWebMsg = nil, nil, nil
	// The same instant: the line decodes to UTC, the stanza's Unix time to the local zone.
	actual.Info.Timestamp = actual.Info.Timestamp.UTC()
	recorded.Info.Timestamp = recorded.Info.Timestamp.UTC()
	if !reflect.DeepEqual(actual, recorded) {
		t.Errorf("%s (%s): dispatched metadata differs\n got %+v\nwant %+v", want.Info.ID, want.Info.Type,
			actual.Info, recorded.Info)
	}
}
